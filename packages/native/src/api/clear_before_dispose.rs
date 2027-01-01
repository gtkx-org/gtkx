use std::ffi::c_void;

use glib::gobject_ffi;
use glib::prelude::{ObjectExt as _, StaticType as _};
use glib::translate::{Borrowed, IntoGlib as _, from_glib_borrow};
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::{native_result, type_from_bigint};
use crate::handle::Handle;
use crate::host::panic_handler::guard_ffi_boundary;
use crate::value::External;

type InstanceFn = unsafe extern "C" fn(*mut gobject_ffi::GObject);

/// How to empty an instance of a type, and how its class disposes it.
struct Disposal {
    clear: InstanceFn,
    dispose: InstanceFn,
}

fn disposal_key() -> glib::Quark {
    glib::Quark::from_static_str(glib::gstr!("gtkx-clear-before-dispose"))
}

fn cleared_key() -> glib::Quark {
    glib::Quark::from_static_str(glib::gstr!("gtkx-cleared"))
}

fn find_disposal(type_: glib::Type) -> Option<&'static Disposal> {
    // SAFETY: the type is registered, and only `clear_before_dispose` sets data under this key,
    // always a `Disposal` that is never freed.
    unsafe {
        gobject_ffi::g_type_get_qdata(type_.into_glib(), disposal_key().into_glib())
            .cast::<Disposal>()
            .as_ref()
    }
}

fn is_final(type_: glib::Type) -> bool {
    // SAFETY: the type is registered.
    unsafe {
        gobject_ffi::g_type_test_flags(type_.into_glib(), gobject_ffi::G_TYPE_FLAG_FINAL) != 0
    }
}

unsafe extern "C" fn clear_and_dispose(gobject: *mut gobject_ffi::GObject) {
    guard_ffi_boundary("clearing an instance before its disposal", || {
        // SAFETY: GObject passes the live instance it disposes.
        let object: Borrowed<glib::Object> = unsafe { from_glib_borrow(gobject) };
        let Some(disposal) = find_disposal(object.type_()) else {
            return;
        };
        // SAFETY: both functions take the live instance, and nothing else uses the key.
        unsafe {
            if object.qdata::<()>(cleared_key()).is_none() {
                object.set_qdata(cleared_key(), ());
                (disposal.clear)(gobject);
            }
            (disposal.dispose)(gobject);
        }
    });
}

/// Calls `clear`, a function that takes only the instance, with each instance of the final type
/// `gtype` before its class disposes it for the first time, whether or not the instance ever had a
/// wrapper. A later call for the same type has no effect.
#[allow(clippy::needless_pass_by_value)]
#[napi(catch_unwind)]
pub fn clear_before_dispose(gtype: BigInt, clear: &External<Handle>) -> Result<()> {
    let type_ = type_from_bigint(&gtype, "clearBeforeDispose")?;
    if !type_.is_a(glib::Object::static_type()) || !is_final(type_) {
        return Err(Error::new(
            Status::InvalidArg,
            format!(
                "clearBeforeDispose: '{}' is not a final GObject type",
                type_.name()
            ),
        ));
    }
    let clear = native_result("clearBeforeDispose", clear.lifecycle_function_ptr())?;
    if find_disposal(type_).is_some() {
        return Ok(());
    }
    // SAFETY: `clear` is a library's function, called as it is declared. The type descends from
    // `GObject`, so its class starts with a `GObjectClass`, which the reference taken here keeps.
    unsafe {
        let clear = std::mem::transmute::<*mut c_void, InstanceFn>(clear);
        let class =
            gobject_ffi::g_type_class_ref(type_.into_glib()).cast::<gobject_ffi::GObjectClass>();
        if let Some(dispose) = (*class).dispose {
            gobject_ffi::g_type_set_qdata(
                type_.into_glib(),
                disposal_key().into_glib(),
                Box::into_raw(Box::new(Disposal { clear, dispose })).cast(),
            );
            (*class).dispose = Some(clear_and_dispose);
        }
    }

    Ok(())
}
