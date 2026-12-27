use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::handle::Handle;
use crate::value::{External, wrapper};

/// Records a signal handler connected through the handle's `GObject` wrapper, so the handler is
/// disconnected once that wrapper is garbage collected, before the object is released.
#[napi(catch_unwind)]
pub fn add_wrapper_handler(handle: &External<Handle>, handler_id: BigInt) -> Result<()> {
    let _lease = crate::api::native_result("add_wrapper_handler", handle.acquire_lease())?;
    let Some(gobject_ptr) = handle.as_gobject_ptr() else {
        return Err(Error::new(
            Status::InvalidArg,
            "add_wrapper_handler: the handle does not reference a GObject",
        ));
    };
    let BigInt { sign_bit, words } = handler_id;
    let [handler_id] = words[..] else {
        return Err(Error::new(
            Status::InvalidArg,
            "add_wrapper_handler: the handler id exceeds the 64-bit range",
        ));
    };
    if sign_bit {
        return Err(Error::new(
            Status::InvalidArg,
            "add_wrapper_handler: the handler id is negative",
        ));
    }
    unsafe { wrapper::add_handler(gobject_ptr, handler_id) };

    Ok(())
}
