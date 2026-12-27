use glib::ffi::g_try_malloc0;
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::write::write_fields;
use crate::api::{bigint_u64, byte_count_from_f64, type_from_js, type_from_u64};
use crate::handle::{Boxed, DeclaredType, Handle, TypeName};
use crate::value::{self, External};

fn boxed_type_from_js(gtype: Option<Unknown<'_>>) -> Result<Option<glib::Type>> {
    let Some(gtype) = gtype else {
        return Ok(None);
    };
    let type_ = type_from_js(gtype, "alloc: boxed")?;
    if !type_.is_a(glib::Type::BOXED) {
        return Err(Error::new(
            Status::InvalidArg,
            "Allocation requires a boxed GType",
        ));
    }
    Ok(Some(type_))
}

/// The type a record allocation declares: none for a record whose library provides no `GType` for
/// it, which arrives as zero.
fn record_type_from(record_type: Option<Unknown<'_>>) -> Result<Option<DeclaredType>> {
    let Some(record_type) = record_type else {
        return Ok(None);
    };
    if record_type.get_type()? == ValueType::String {
        let name = String::from_unknown(record_type)?;
        return Ok(Some(DeclaredType::Record(TypeName::intern(&name))));
    }
    Ok(match bigint_u64(record_type)? {
        (0, _) => None,
        (gtype, lossless) => Some(DeclaredType::Boxed(type_from_u64(
            gtype,
            lossless,
            "alloc: record",
        )?)),
    })
}

pub(crate) fn alloc_handle(
    size: usize,
    type_: Option<glib::Type>,
    holds_pointers: bool,
) -> Result<Handle> {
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
        .with_value_safety(type_.is_none() && !holds_pointers))
}

fn alloc_declared(
    size: f64,
    gtype: Option<Unknown<'_>>,
    holds_pointers: Option<bool>,
    record_type: Option<Unknown<'_>>,
) -> Result<Handle> {
    let type_ = boxed_type_from_js(gtype)?;
    let declared_type = record_type_from(record_type)?;

    Ok(alloc_handle(
        byte_count_from_f64(size, "alloc: size")?,
        type_,
        holds_pointers.unwrap_or(false),
    )?
    .with_declared_type(declared_type))
}

fn into_external(handle: Handle) -> External<Handle> {
    let size_hint = handle.size_hint();
    External::with_size_hint(handle, size_hint)
}

/// Allocates a zero-filled native memory block of `size` bytes and returns an opaque handle to it,
/// or throws when the memory cannot be allocated. A block allocated as a boxed `gtype` has that
/// type's layout, which may hold pointers, and so has a block `holdsPointers` marks, such as the
/// storage of a record a call fills; the public field accessors refuse both. Any other block holds
/// plain values. A block allocated for a record, by the record's boxed `GType` or by the name its
/// library gives it, passes only where that record is expected.
#[napi(catch_unwind)]
pub fn alloc(
    size: f64,
    #[napi(ts_arg_type = "bigint | undefined | null")] gtype: Option<Unknown<'_>>,
    holds_pointers: Option<bool>,
    #[napi(ts_arg_type = "bigint | string | undefined | null")] record_type: Option<Unknown<'_>>,
) -> Result<External<Handle>> {
    Ok(into_external(alloc_declared(
        size,
        gtype,
        holds_pointers,
        record_type,
    )?))
}

/// Allocates a block as [`alloc`] does and writes each of `values` that is not undefined into the
/// field at the same index of `fields`, throwing when a field refuses its value.
#[napi(catch_unwind)]
pub fn alloc_with_fields(
    env: &Env,
    #[napi(ts_arg_type = "ExternalObject<CompiledFields>")] fields: Unknown<'_>,
    values: Array<'_>,
    size: f64,
    #[napi(ts_arg_type = "bigint | undefined | null")] gtype: Option<Unknown<'_>>,
    holds_pointers: Option<bool>,
    #[napi(ts_arg_type = "bigint | string | undefined | null")] record_type: Option<Unknown<'_>>,
) -> Result<External<Handle>> {
    let handle = alloc_declared(size, gtype, holds_pointers, record_type)?;
    write_fields(*env, &handle, value::read_external(fields)?, &values)?;

    Ok(into_external(handle))
}
