use std::ffi::c_void;

use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::native_result;
use crate::ffi::library_cache::LibraryHandle;
use crate::handle::Handle;
use crate::value::External;

/// Opens exactly one library candidate for the lifetime of the process. `is_global` makes its
/// symbols visible to every library that the process loads, and is off by default as in `dlopen`.
#[allow(clippy::needless_pass_by_value)]
#[napi(catch_unwind)]
pub fn open_library(candidate: String, is_global: Option<bool>) -> Result<External<LibraryHandle>> {
    native_result(
        "open_library",
        LibraryHandle::open(&candidate, is_global.unwrap_or(false)),
    )
    .map(External::new)
}

/// Resolves an executable handle that retains its library. Optional lookup returns null only
/// for absent symbols; malformed names and loader errors remain errors.
#[allow(clippy::needless_pass_by_value)]
#[napi(catch_unwind)]
pub fn resolve_symbol(
    library: &External<LibraryHandle>,
    symbol_name: String,
    optional: bool,
) -> Result<Option<External<Handle>>> {
    let ptr = native_result("resolve_symbol", unsafe {
        library.resolve_symbol::<*mut c_void>(&symbol_name, optional)
    })?;
    Ok(ptr.map(|ptr| External::new(Handle::library_function(ptr, library.owner()))))
}
