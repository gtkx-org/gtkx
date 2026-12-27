use std::ffi::c_void;

use napi::Env;
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::descriptor::CompiledDescriptor;
use crate::api::read::read_field_at;
use crate::api::write::write_field_at;
use crate::api::{byte_count_from_f64, handle_memory_range, native_result};
use crate::ffi::codec::Codec;
use crate::handle::{Handle, LeaseScope};
use crate::value::{self, External};

/// Reads and decodes the field described by `descriptor`, sitting `offset` bytes
/// into the handle's memory, and rejects a handle that points at nothing rather than reading at
/// the bare offset. A field the descriptor marks as stored inline decodes to a handle aliasing the
/// owner's memory, so writing one of its own fields reaches the owner.
#[napi(catch_unwind)]
pub fn read_field<'env>(
    env: &'env Env,
    #[napi(ts_arg_type = "ExternalObject<CompiledDescriptor>")] descriptor: Unknown<'_>,
    #[napi(ts_arg_type = "ExternalObject<Handle>")] handle: Unknown<'_>,
    offset: f64,
) -> Result<Unknown<'env>> {
    let offset = byte_count_from_f64(offset, "field read: offset")?;

    read_field_at(
        env,
        value::read_handle(handle)?,
        read_descriptor(descriptor)?,
        offset,
    )
}

/// Encodes `value` with `descriptor` and writes it `offset` bytes into the
/// handle's memory, rejecting a handle that points at nothing rather than writing at the bare
/// offset.
#[napi(catch_unwind)]
pub fn write_field<'env>(
    env: &'env Env,
    #[napi(ts_arg_type = "ExternalObject<CompiledDescriptor>")] descriptor: Unknown<'_>,
    #[napi(ts_arg_type = "ExternalObject<Handle>")] handle: Unknown<'_>,
    offset: f64,
    value: Unknown<'_>,
) -> Result<Unknown<'env>> {
    let offset = byte_count_from_f64(offset, "field write: offset")?;

    write_field_at(
        env,
        value::read_handle(handle)?,
        read_descriptor(descriptor)?,
        offset,
        value,
    )
}

/// Reads a field like [`read_field`], from memory that holds plain values only: a block `alloc`
/// made without a type, a record whose descriptor marks its layout value-safe, or an inline field
/// of such a layout. Any other handle is refused, since its memory may hold a pointer or a `GType`.
#[napi(catch_unwind)]
pub fn read_value_field<'env>(
    env: &'env Env,
    #[napi(ts_arg_type = "ExternalObject<CompiledDescriptor>")] descriptor: Unknown<'_>,
    #[napi(ts_arg_type = "ExternalObject<Handle>")] handle: Unknown<'_>,
    offset: f64,
) -> Result<Unknown<'env>> {
    let offset = byte_count_from_f64(offset, "field read: offset")?;
    let handle = value::read_handle(handle)?;
    native_result("field read", handle.check_value_safe())?;

    read_field_at(env, handle, read_descriptor(descriptor)?, offset)
}

/// Writes a field like [`write_field`], into memory that holds plain values only, as
/// [`read_value_field`] requires.
#[napi(catch_unwind)]
pub fn write_value_field<'env>(
    env: &'env Env,
    #[napi(ts_arg_type = "ExternalObject<CompiledDescriptor>")] descriptor: Unknown<'_>,
    #[napi(ts_arg_type = "ExternalObject<Handle>")] handle: Unknown<'_>,
    offset: f64,
    value: Unknown<'_>,
) -> Result<Unknown<'env>> {
    let offset = byte_count_from_f64(offset, "field write: offset")?;
    let handle = value::read_handle(handle)?;
    native_result("field write", handle.check_value_safe())?;

    write_field_at(env, handle, read_descriptor(descriptor)?, offset, value)
}

fn read_descriptor(descriptor: Unknown<'_>) -> Result<&CompiledDescriptor> {
    value::read_external(descriptor)
}

/// One field a record constructor writes.
#[napi(object, object_to_js = false)]
pub struct FieldSpec {
    /// How the field's bytes are marshalled.
    #[napi(ts_type = "ExternalObject<CompiledDescriptor>")]
    pub descriptor: CompiledDescriptor,
    /// The field's byte offset in the record.
    pub offset: f64,
}

/// The fields a record constructor writes, each with its codec and byte offset.
pub struct CompiledFields(Vec<(Codec, usize)>);

impl CompiledFields {
    pub(crate) fn iter(&self) -> impl Iterator<Item = (&Codec, usize)> {
        self.0.iter().map(|(codec, offset)| (codec, *offset))
    }
}

/// Compiles the fields a record constructor writes, for
/// [`alloc_with_fields`](crate::api::alloc::alloc_with_fields) to write as it allocates the record.
#[napi(catch_unwind)]
pub fn compile_fields(fields: Vec<FieldSpec>) -> Result<External<CompiledFields>> {
    let fields = fields
        .into_iter()
        .map(|field| {
            let offset = byte_count_from_f64(field.offset, "compile fields: offset")?;
            Ok((field.descriptor.into_codec(), offset))
        })
        .collect::<Result<_>>()?;

    Ok(External::new(CompiledFields(fields)))
}

/// An array a record points to, with the element count the record stores beside the pointer.
#[napi(object, object_from_js = false)]
pub struct CountedArray {
    /// The element count the record stores.
    pub length: u32,
    /// A handle over the `length` elements that keeps the record alive, and whose fields are as
    /// writable as the record's.
    pub data: External<Handle>,
}

/// Reads the array pointer `pointer_offset` bytes into the handle's memory and its element count,
/// a 32-bit integer `count_offset` bytes in, and returns the count with a handle bounded to
/// `count * stride` bytes of the array. The extent comes from the record itself, never from the
/// caller.
#[napi(catch_unwind)]
pub fn read_counted_array(
    handle: &External<Handle>,
    pointer_offset: f64,
    count_offset: f64,
    stride: f64,
) -> Result<CountedArray> {
    let pointer_offset = byte_count_from_f64(pointer_offset, "counted array: pointer offset")?;
    let count_offset = byte_count_from_f64(count_offset, "counted array: count offset")?;
    let stride = byte_count_from_f64(stride, "counted array: stride")?;
    let _leases = LeaseScope::open();
    let count_ptr = handle_memory_range(handle, count_offset, size_of::<i32>(), "counted array")?;
    // SAFETY: `handle_memory_range` checked that the four bytes lie inside the record's memory.
    let count = unsafe { count_ptr.cast::<i32>().read_unaligned() };
    let length = u32::try_from(count).map_err(|_| {
        Error::new(
            Status::InvalidArg,
            format!("counted array: the record stores a negative element count, {count}"),
        )
    })?;
    let data_ptr = handle_memory_range(
        handle,
        pointer_offset,
        size_of::<*mut c_void>(),
        "counted array",
    )?;
    // SAFETY: `handle_memory_range` checked that the pointer lies inside the record's memory.
    let data = unsafe { data_ptr.cast::<*mut c_void>().read_unaligned() };
    if data.is_null() && length > 0 {
        return Err(Error::new(
            Status::InvalidArg,
            format!("counted array: the record stores {length} elements behind a null pointer"),
        ));
    }
    let bytes = (length as usize).checked_mul(stride).ok_or_else(|| {
        Error::new(
            Status::InvalidArg,
            "counted array: the array exceeds the address space",
        )
    })?;

    Ok(CountedArray {
        length,
        data: External::new(
            Handle::pointer(data, handle)
                .with_allocated_bytes(bytes)
                .with_access(handle.access()),
        ),
    })
}
