use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::handle::Handle;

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
#[must_use]
pub fn get_fundamental_identity(handle: &External<Handle>) -> Option<FundamentalIdentity> {
    let fundamental = handle.as_fundamental()?;

    Some(FundamentalIdentity {
        key: fundamental.key()?,
        owned: fundamental.is_owned(),
    })
}
