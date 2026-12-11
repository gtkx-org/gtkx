use std::ffi::c_void;
use std::rc::Rc;

use glib::translate::from_glib_full;
use napi::bindgen_prelude::*;
use napi::{Env, sys};
use napi_derive::napi;

use crate::host::panic_handler::guard_ffi_boundary;
use crate::value::wrapper;

struct FinalizeData {
    gobject_ptr: *mut glib::gobject_ffi::GObject,
    napi_ref: sys::napi_ref,
    bound_ref: sys::napi_ref,
    wrapper_handle: Option<Rc<wrapper::WrapperHandle>>,
    generation: u64,
}

unsafe extern "C" fn on_wrapper_finalize(
    env: sys::napi_env,
    finalize_data: *mut c_void,
    _finalize_hint: *mut c_void,
) {
    guard_ffi_boundary("wrapper finalization", || {
        let mut data = unsafe { Box::from_raw(finalize_data.cast::<FinalizeData>()) };
        unsafe {
            wrapper::schedule_cleanup(
                env,
                data.wrapper_handle.take(),
                data.generation,
                data.gobject_ptr,
                data.napi_ref,
                data.bound_ref,
            );
        }
    });
}

/// Attaches the JavaScript `wrapper` object to the handle's `GObject` and registers a finalizer
/// that releases it when the wrapper is garbage collected. A retained wrapper stays alive for as
/// long as native code references the object; any other wrapper is collected once JavaScript no
/// longer references it, until `retainWrapper` retains it. While the wrapper stays installed, a
/// decoded instance of the object is this same handle, for as long as JavaScript still reaches it.
#[napi(catch_unwind)]
pub fn set_wrapper(
    env: Env,
    #[napi(ts_arg_type = "ExternalObject<Handle>")] handle: Unknown<'_>,
    wrapper: Object<'_>,
    is_retained: bool,
) -> Result<()> {
    let handle_value = handle.raw();
    let handle = crate::value::read_handle(handle)?;
    let _lease = crate::api::native_result("set_wrapper", handle.acquire_lease())?;
    let Some(gobject_ptr) = handle.as_gobject_ptr() else {
        return Err(Error::new(
            Status::InvalidArg,
            "set_wrapper: the handle does not reference a GObject",
        ));
    };

    let mut bound_ref: sys::napi_ref = std::ptr::null_mut();
    check_status!(
        // SAFETY: `handle_value` is an argument of this call in `env`, and a reference with no
        // count leaves its value free to be collected.
        unsafe { sys::napi_create_reference(env.raw(), handle_value, 0, &raw mut bound_ref) },
        "failed to reference the wrapper's handle"
    )?;
    let data = Box::into_raw(Box::new(FinalizeData {
        gobject_ptr,
        napi_ref: std::ptr::null_mut(),
        bound_ref,
        wrapper_handle: None,
        generation: 0,
    }));

    let mut raw_ref: sys::napi_ref = std::ptr::null_mut();
    let status = unsafe {
        sys::napi_add_finalizer(
            env.raw(),
            wrapper.raw(),
            data.cast::<c_void>(),
            Some(on_wrapper_finalize),
            std::ptr::null_mut(),
            &raw mut raw_ref,
        )
    };
    if status != sys::Status::napi_ok {
        drop(unsafe { Box::from_raw(data) });
        // SAFETY: no finalizer was registered, so nothing else holds `bound_ref`.
        unsafe { sys::napi_delete_reference(env.raw(), bound_ref) };
        return Err(Error::new(
            Status::GenericFailure,
            "failed to add wrapper finalizer",
        ));
    }
    unsafe { (*data).napi_ref = raw_ref };

    if is_retained {
        let mut ref_count: u32 = 0;
        unsafe { sys::napi_reference_ref(env.raw(), raw_ref, &raw mut ref_count) };
    }
    let pinned: glib::Object =
        unsafe { from_glib_full(glib::gobject_ffi::g_object_ref(gobject_ptr)) };
    let owned = handle.take_owned();
    let (wrapper_handle, generation) =
        unsafe { wrapper::install(gobject_ptr, raw_ref, bound_ref, is_retained) };
    handle.track_wrapper(&wrapper_handle);
    drop(owned);
    unsafe {
        (*data).wrapper_handle = Some(wrapper_handle);
        (*data).generation = generation;
    }
    drop(pinned);

    Ok(())
}
