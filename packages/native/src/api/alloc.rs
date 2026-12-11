use glib::ffi::g_try_malloc0;
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::{byte_count_from_f64, type_from_bigint};
use crate::handle::{Boxed, Handle};

fn boxed_type_from_bigint(gtype: Option<BigInt>) -> Result<Option<glib::Type>> {
    let Some(gtype) = gtype else {
        return Ok(None);
    };
    let type_ = type_from_bigint(&gtype, "alloc: boxed")?;
    if !type_.is_a(glib::Type::BOXED) {
        return Err(Error::new(
            Status::InvalidArg,
            "Allocation requires a boxed GType",
        ));
    }
    Ok(Some(type_))
}

pub(crate) fn alloc_handle(size: usize, type_: Option<glib::Type>) -> Result<Handle> {
    // SAFETY: `g_try_malloc0` accepts any size and returns null when it cannot allocate it.
    let ptr = unsafe { g_try_malloc0(size.max(1)) };
    if ptr.is_null() {
        return Err(Error::new(
            Status::GenericFailure,
            format!("alloc: could not allocate {size} bytes"),
        ));
    }
    let handle = match type_ {
        Some(type_) => Handle::from(Boxed::from_glib_full(type_, ptr)),
        None => Handle::owned_struct(ptr),
    };

    Ok(handle
        .with_allocated_bytes(size)
        .with_value_safety(type_.is_none()))
}

/// Allocates a zero-filled native memory block of `size` bytes and returns an opaque handle to it,
/// or throws when the memory cannot be allocated. A block allocated as a boxed `gtype` has that
/// type's layout, which may hold pointers, so the public field accessors refuse it; a block without
/// a type holds plain values.
#[napi(catch_unwind)]
pub fn alloc(size: f64, gtype: Option<BigInt>) -> Result<External<Handle>> {
    let type_ = boxed_type_from_bigint(gtype)?;
    let handle = alloc_handle(byte_count_from_f64(size, "alloc: size")?, type_)?;
    let size_hint = handle.size_hint();
    Ok(External::new_with_size_hint(handle, size_hint))
}
