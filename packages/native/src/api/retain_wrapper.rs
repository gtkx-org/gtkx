use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::handle::Handle;
use crate::value::{External, wrapper};

/// Keeps the JavaScript wrapper of the handle's `GObject` alive for as long as native code
/// references the object, as a wrapper JavaScript state is stored on must be. Does nothing once the
/// object has ended.
#[napi(catch_unwind)]
pub fn retain_wrapper(handle: &External<Handle>) -> Result<()> {
    let Ok(_lease) = handle.acquire_lease() else {
        return Ok(());
    };
    let Some(gobject_ptr) = handle.as_gobject_ptr() else {
        return Err(Error::new(
            Status::InvalidArg,
            "retain_wrapper: the handle does not reference a GObject",
        ));
    };
    unsafe { wrapper::retain(gobject_ptr) };

    Ok(())
}
