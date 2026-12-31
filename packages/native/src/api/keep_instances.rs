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

type ClearFn = unsafe extern "C" fn(*mut c_void, *mut c_void);

fn clear_key() -> glib::Quark {
    glib::Quark::from_static_str(glib::gstr!("gtkx-kept-instance-clear"))
}

fn clear_fn(type_: glib::Type) -> Option<ClearFn> {
    std::iter::successors(Some(type_), |type_| type_.parent()).find_map(|type_| {
        // SAFETY: the type is registered, and only `keep_instances` sets data under this key, always
        // a `ClearFn`, which is null where it set none.
        unsafe {
            std::mem::transmute::<*mut c_void, Option<ClearFn>>(gobject_ffi::g_type_get_qdata(
                type_.into_glib(),
                clear_key().into_glib(),
            ))
        }
    })
}

unsafe extern "C" fn keep_instance(gobject: *mut gobject_ffi::GObject) {
    guard_ffi_boundary("keeping an instance", || {
        // SAFETY: GObject passes the live instance it disposes, and a reference added here outlives
        // the one whose release disposes it.
        let object: Borrowed<glib::Object> = unsafe {
            gobject_ffi::g_object_ref(gobject);
            from_glib_borrow(gobject)
        };
        // SAFETY: the class of `GObject` exists as long as any instance does, and its `dispose` and
        // the function `keep_instances` stored take the live instance.
        unsafe {
            let base = gobject_ffi::g_type_class_peek(gobject_ffi::G_TYPE_OBJECT)
                .cast::<gobject_ffi::GObjectClass>();
            if let Some(dispose) = (*base).dispose {
                dispose(gobject);
            }
            if let Some(clear) = clear_fn(object.type_()) {
                clear(gobject.cast(), std::ptr::null_mut());
            }
        }
    });
}

/// Keeps every instance of `gtype` in memory for the rest of the process, whether or not it ever
/// had a wrapper. An instance that loses its last reference is not disposed by its class: its signal
/// handlers are disconnected and its weak references end, and `clear`, a setter that accepts null,
/// is called with null to empty it.
#[allow(clippy::needless_pass_by_value)]
#[napi(catch_unwind)]
pub fn keep_instances(gtype: BigInt, clear: &External<Handle>) -> Result<()> {
    let type_ = type_from_bigint(&gtype, "keep_instances")?;
    if !type_.is_a(glib::Object::static_type()) {
        return Err(Error::new(
            Status::InvalidArg,
            format!("keep_instances: '{}' is not a GObject type", type_.name()),
        ));
    }
    let clear = native_result("keep_instances", clear.lifecycle_function_ptr())?;
    // SAFETY: `clear` is a library's setter, called as it is declared. The type descends from
    // `GObject`, so its class starts with a `GObjectClass`, which the reference taken here keeps.
    unsafe {
        gobject_ffi::g_type_set_qdata(type_.into_glib(), clear_key().into_glib(), clear);
        let class =
            gobject_ffi::g_type_class_ref(type_.into_glib()).cast::<gobject_ffi::GObjectClass>();
        (*class).dispose = Some(keep_instance);
    }

    Ok(())
}
