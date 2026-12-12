use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::native_result;
use crate::handle::{Handle, Release};

/// Ends a handle now instead of when it is collected: an owned boxed value is freed through its free
/// function, a plain struct or a borrowed value ends, and every later use of the handle or its
/// fields throws, as does every later use of a record a call filled or returned that points into
/// it. Releasing a handle that has already ended is harmless; a value a native operation still in
/// progress is using, and every other kind of handle, is refused.
#[napi(catch_unwind)]
pub fn release_handle(handle: &External<Handle>) -> Result<()> {
    native_result("releaseHandle", handle.release(Release::Early))
}

/// Throws unless a call may release the record behind a handle: memory GTKX owns, or storage a
/// caller lends a callback to fill. A view of memory a library keeps is refused before the call,
/// since releasing it would free what the library still uses.
#[napi(catch_unwind)]
pub fn check_releasable(handle: &External<Handle>) -> Result<()> {
    native_result("release", handle.check_releasable())
}

/// Whether the instance a handle references can still be used: false once the handle has been
/// released, its borrow has ended or its object is gone.
#[napi(catch_unwind)]
#[must_use]
pub fn is_handle_alive(handle: &External<Handle>) -> bool {
    handle.acquire_lease().is_ok()
}
