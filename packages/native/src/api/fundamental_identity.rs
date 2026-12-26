use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::handle::Fundamental;
use crate::value;

fn find_key(handle: Unknown<'_>, owned: bool) -> Result<Option<i64>> {
    Ok(value::read_handle(handle)?
        .as_fundamental()
        .filter(|fundamental| fundamental.is_owned() == owned)
        .and_then(Fundamental::key))
}

/// Returns the key of the fundamental instance the handle owns a reference to, or null for a
/// borrowed handle, an ended borrow or another handle kind. Native assigns the key in sequence to
/// each instance an owned handle references and never reuses it, so it identifies the instance only while
/// that instance remains alive, which the owned handle ensures for a cached wrapper's lifetime.
#[napi(catch_unwind)]
pub fn find_owned_fundamental_key(
    #[napi(ts_arg_type = "ExternalObject<Handle>")] handle: Unknown<'_>,
) -> Result<Option<i64>> {
    find_key(handle, true)
}

/// Returns the key of the fundamental instance a borrowed handle names, as
/// [`find_owned_fundamental_key`] gives it, or null for an owned handle, an ended borrow, another
/// handle kind, or an instance no owned handle names.
#[napi(catch_unwind)]
pub fn find_borrowed_fundamental_key(
    #[napi(ts_arg_type = "ExternalObject<Handle>")] handle: Unknown<'_>,
) -> Result<Option<i64>> {
    find_key(handle, false)
}
