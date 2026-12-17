use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::value;

/// The identity of a live fundamental instance and whether this handle owns a reference to it.
/// The key is a number native assigns in sequence to each instance an owned handle names, and it
/// is never reused, so it names the instance only while that instance remains alive.
#[napi(object)]
pub struct FundamentalIdentity {
    pub key: i64,
    pub owned: bool,
}

/// Returns a fundamental instance's identity, or null for another handle kind, an ended borrow,
/// or a borrowed handle of an instance no owned handle names. Only an owned handle can keep the
/// identity valid for a cached JavaScript wrapper's lifetime.
#[napi(catch_unwind)]
pub fn get_fundamental_identity(
    #[napi(ts_arg_type = "ExternalObject<Handle>")] handle: Unknown<'_>,
) -> Result<Option<FundamentalIdentity>> {
    let Some(fundamental) = value::read_handle(handle)?.as_fundamental() else {
        return Ok(None);
    };

    Ok(fundamental.key().map(|key| FundamentalIdentity {
        key,
        owned: fundamental.is_owned(),
    }))
}
