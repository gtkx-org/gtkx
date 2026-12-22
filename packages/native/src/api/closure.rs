use std::ffi::c_void;

use glib::gobject_ffi;
use glib::prelude::{StaticType as _, ToValue as _};
use napi::Env;
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::bind::FunctionSignature;
use crate::api::native_result;
use crate::ffi::Stash;
use crate::ffi::closure::{CallbackRole, ClosureState, call_signal_override};
use crate::ffi::codec::{
    CallbackCodec, CallbackReleasePolicy, CallbackScope, Codec, DestroyNotifyKind, Encoder as _,
};
use crate::handle::{Boxed, Handle};
use crate::host::callback_error::CallbackErrorScope;

type MarshalFn = unsafe extern "C" fn(
    *mut gobject_ffi::GClosure,
    *mut gobject_ffi::GValue,
    u32,
    *const gobject_ffi::GValue,
    *mut c_void,
    *mut c_void,
);

const LAST_GLIB_FUNDAMENTAL: glib::ffi::GType = (gobject_ffi::G_TYPE_RESERVED_GLIB_LAST
    as glib::ffi::GType)
    << gobject_ffi::G_TYPE_FUNDAMENTAL_SHIFT;

unsafe extern "C" fn release_callback(data: *mut c_void, _closure: *mut gobject_ffi::GClosure) {
    unsafe { ClosureState::destroy(data) };
}

/// `GLib`'s generic marshal converts only its own fundamental types and passes a null argument
/// pointer for any other, such as `GdkEvent`. When an emission has such an argument, hand the
/// marshal copies of its values with each such argument as the pointer its value holds. The
/// copies borrow their contents from the emission's values and are never unset.
unsafe extern "C" fn marshal_generic(
    closure: *mut gobject_ffi::GClosure,
    return_value: *mut gobject_ffi::GValue,
    n_param_values: u32,
    param_values: *const gobject_ffi::GValue,
    invocation_hint: *mut c_void,
    marshal_data: *mut c_void,
) {
    // SAFETY: GLib passes `n_param_values` initialized values, and `converted` outlives the call.
    unsafe {
        let params = std::slice::from_raw_parts(param_values, n_param_values as usize);
        let converted = params
            .iter()
            .any(|value| is_foreign_fundamental(value))
            .then(|| {
                params
                    .iter()
                    .map(|value| generic_marshal_value(value))
                    .collect::<Vec<_>>()
            });
        gobject_ffi::g_cclosure_marshal_generic(
            closure,
            return_value,
            n_param_values,
            converted.as_ref().map_or(param_values, Vec::as_ptr),
            invocation_hint,
            marshal_data,
        );
    }
}

/// # Safety
/// `value` must be initialized.
unsafe fn is_foreign_fundamental(value: &gobject_ffi::GValue) -> bool {
    // SAFETY: the caller guarantees `value` is initialized.
    unsafe { gobject_ffi::g_type_fundamental(value.g_type) > LAST_GLIB_FUNDAMENTAL }
}

/// # Safety
/// `value` must be initialized.
unsafe fn generic_marshal_value(value: &gobject_ffi::GValue) -> gobject_ffi::GValue {
    // SAFETY: the caller guarantees `value` is initialized.
    unsafe {
        if !is_foreign_fundamental(value) {
            return *value;
        }
        gobject_ffi::g_value_peek_pointer(value)
            .to_value()
            .into_raw()
    }
}

/// The generic C marshal takes a borrowed callback result into its `GValue`. During emitv,
/// retain each result before an accumulator or a later handler can reset that `GValue`. Native
/// emissions use a different argument array and retain their existing C return convention.
unsafe extern "C" fn marshal_borrowed_object(
    closure: *mut gobject_ffi::GClosure,
    return_value: *mut gobject_ffi::GValue,
    n_param_values: u32,
    param_values: *const gobject_ffi::GValue,
    invocation_hint: *mut c_void,
    marshal_data: *mut c_void,
) {
    unsafe {
        marshal_generic(
            closure,
            return_value,
            n_param_values,
            param_values,
            invocation_hint,
            marshal_data,
        );
        if !return_value.is_null() && super::signal::is_synthetic_emission(param_values) {
            let object = gobject_ffi::g_value_get_object(return_value);
            if !object.is_null() {
                gobject_ffi::g_object_ref(object);
            }
        }
    }
}

/// Runs a signal override through `marshal`, a [`MarshalFn`], or the handler it overrides when the
/// override refuses its emitter.
unsafe extern "C" fn marshal_override(
    closure: *mut gobject_ffi::GClosure,
    return_value: *mut gobject_ffi::GValue,
    n_param_values: u32,
    param_values: *const gobject_ffi::GValue,
    invocation_hint: *mut c_void,
    marshal: *mut c_void,
) {
    // SAFETY: `create_closure` passes the marshal of the closure it creates, and GLib passes the
    // arguments of a marshal, inside the emission that the chained handler belongs to.
    unsafe {
        let marshal = std::mem::transmute::<*mut c_void, MarshalFn>(marshal);
        let has_accepted = call_signal_override(|| {
            marshal(
                closure,
                return_value,
                n_param_values,
                param_values,
                invocation_hint,
                std::ptr::null_mut(),
            );
        });
        if has_accepted {
            return;
        }
        // GLib chains the innermost emission of the instance, which another thread may have started
        // since.
        let emitter = gobject_ffi::g_value_peek_pointer(param_values);
        if gobject_ffi::g_signal_get_invocation_hint(emitter.cast()).cast() == invocation_hint {
            gobject_ffi::g_signal_chain_from_overridden(param_values, return_value);
        }
    }
}

#[napi(
    discriminant = "kind",
    discriminant_case = "camelCase",
    object_to_js = false
)]
#[derive(Clone, Copy)]
pub enum FunctionOptions {
    Pointer,
    Closure {
        generic_marshal: bool,
        is_floating: bool,
        is_signal_override: bool,
    },
}

/// Creates an owned callback pointer or a `GClosure` from a compiled signature.
/// For closures, a generic marshal calls the typed callback; otherwise the callback is the marshal.
/// A floating closure stays as `g_cclosure_new` returns it, for C to adopt by sinking it. Any other
/// is sunk, so that C sinking it cannot take the handle's own reference. For an instance whose
/// wrapper was collected, a signal override leaves the emission to the handler it overrides.
#[napi(catch_unwind, ts_return_type = "ExternalObject<Handle>")]
pub fn create_function<'e>(
    env: &'e Env,
    signature: &External<FunctionSignature>,
    callback: Unknown<'e>,
    options: FunctionOptions,
) -> Result<Unknown<'e>> {
    let _errors = CallbackErrorScope::open(*env);
    let _leases = crate::handle::LeaseScope::open();
    signature.ensure_callback()?;
    let is_closure = matches!(options, FunctionOptions::Closure { .. });
    let codec = CallbackCodec {
        signature: (**signature).clone(),
        scope: if is_closure {
            CallbackScope::Notified
        } else {
            CallbackScope::Call
        },
        has_user_data: is_closure,
        has_destroy: is_closure,
        destroy_kind: if is_closure {
            DestroyNotifyKind::ClosureNotify
        } else {
            DestroyNotifyKind::DestroyNotify
        },
        release_policy: CallbackReleasePolicy::Scope,
        fallback_resolver: None,
    };
    match options {
        FunctionOptions::Pointer => {
            super::value_pointer::create_callback(env, &Codec::Callback(codec), callback)
        }
        FunctionOptions::Closure {
            generic_marshal,
            is_floating,
            is_signal_override,
        } => {
            let handle = create_closure(
                env,
                &codec,
                callback,
                generic_marshal,
                is_floating,
                is_signal_override,
            )?;
            crate::value::handle_to_unknown(env, handle)
        }
    }
}

fn create_closure(
    env: &Env,
    codec: &CallbackCodec,
    callback: Unknown<'_>,
    generic_marshal: bool,
    is_floating: bool,
    is_signal_override: bool,
) -> Result<Handle> {
    let Stash::Callback(encoded) = native_result("create_function", codec.encode(env, callback))?
    else {
        return Err(Error::from_reason(
            "A GClosure requires an encoded callback",
        ));
    };
    let data = encoded
        .closure_data()
        .ok_or_else(|| Error::from_reason("A GClosure requires a non-null callback"))?;
    data.set_role(if generic_marshal {
        CallbackRole::ClosureCallback
    } else {
        CallbackRole::ClosureMarshal
    });
    let function = encoded.function_pointer();
    let callback_fn =
        unsafe { std::mem::transmute::<*mut c_void, unsafe extern "C" fn()>(function) };
    let closure = unsafe {
        gobject_ffi::g_cclosure_new(
            Some(callback_fn),
            data.state_ptr.get().cast(),
            Some(release_callback),
        )
    };
    if closure.is_null() {
        return Err(Error::from_reason("Could not allocate a GClosure"));
    }
    encoded.disarm_pending_transfer();
    let handle = Handle::from(Boxed::from_glib_full(
        glib::Closure::static_type(),
        closure.cast(),
    ));
    let marshal: MarshalFn = if generic_marshal {
        if matches!(&codec.return_codec, Codec::Object(object) if object.ownership.is_borrowed()) {
            marshal_borrowed_object
        } else if codec
            .arg_codecs
            .iter()
            .any(|arg| matches!(arg, Codec::Fundamental(_)))
        {
            marshal_generic
        } else {
            gobject_ffi::g_cclosure_marshal_generic
        }
    } else {
        unsafe { std::mem::transmute::<*mut c_void, MarshalFn>(function) }
    };
    unsafe {
        if !is_floating {
            gobject_ffi::g_closure_ref(closure);
            gobject_ffi::g_closure_sink(closure);
        }
        gobject_ffi::g_closure_set_marshal(closure, Some(marshal));
        if is_signal_override {
            gobject_ffi::g_closure_set_meta_marshal(
                closure,
                marshal as *mut c_void,
                Some(marshal_override),
            );
        }
    }
    Ok(handle)
}
