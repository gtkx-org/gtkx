use std::ffi::c_void;

use napi::bindgen_prelude::*;
use napi::{Env, ValueType};

use crate::ffi::codec::ArgumentTypeError;
use crate::handle::{Handle, HandleClass};

mod closure;
pub(crate) mod roots;
mod view;

pub mod pending_wrapper;
pub mod text;
pub mod wrapper;

pub use closure::ClosureHandle;
pub use view::{TypedView, ViewKind};

const MAX_JS_ARRAY_LENGTH: u32 = 134_217_728;

pub fn read_napi<T: FromNapiValue>(value: Unknown<'_>) -> Result<T> {
    T::from_unknown(value)
}

/// Borrows the payload of an `External<T>` without registering it with napi's borrow tracking,
/// which rejects reference conversions outside generated argument conversion. Payloads are only
/// ever shared, so no exclusive reference can alias the result.
pub fn read_external<T: 'static>(value: Unknown<'_>) -> Result<&T> {
    let mut payload = std::ptr::null_mut();
    check_status!(
        unsafe { sys::napi_get_value_external(value.value().env, value.raw(), &raw mut payload) },
        "Failed to get external value"
    )?;
    // SAFETY: napi validates that the payload is a live `External<T>`, and this crate never
    // creates a mutable reference to one.
    unsafe { External::<T>::inner_from_raw(payload) }.ok_or_else(|| {
        Error::new(
            Status::InvalidArg,
            format!("Expected an External<{}>", std::any::type_name::<T>()),
        )
    })
}

pub fn read_handle(value: Unknown<'_>) -> Result<&Handle> {
    read_external(value)
}

pub fn handle_ptr(value: Unknown<'_>, type_name: &str) -> anyhow::Result<*mut c_void> {
    handle_ptr_checked(value, type_name, |_| Ok(()))
}

/// Same as [`handle_ptr`], but runs `check` against the handle before yielding its pointer, so a
/// codec can reject an instance of the wrong type instead of handing it to C.
pub fn handle_ptr_checked(
    value: Unknown<'_>,
    type_name: &str,
    check: impl FnOnce(&Handle) -> anyhow::Result<()>,
) -> anyhow::Result<*mut c_void> {
    extract_handle_ptr(value, type_name, |handle| {
        anyhow::ensure!(
            handle.class() != HandleClass::Function,
            ArgumentTypeError(format!(
                "The {type_name} handle references a function instead of data memory"
            ))
        );
        check(handle)
    })
}

/// A JavaScript value of `value_type` as an error message names it, such as `a string` or `null`.
#[must_use]
pub fn type_description(value_type: ValueType) -> &'static str {
    match value_type {
        ValueType::Undefined => "undefined",
        ValueType::Null => "null",
        ValueType::Boolean => "a boolean",
        ValueType::Number => "a number",
        ValueType::String => "a string",
        ValueType::Symbol => "a symbol",
        ValueType::Object => "an object",
        ValueType::Function => "a function",
        ValueType::External => "a native handle",
        ValueType::BigInt => "a bigint",
        ValueType::Unknown => "a value of unknown type",
    }
}

pub fn opaque_ptr(value: Unknown<'_>, type_name: &str) -> anyhow::Result<*mut c_void> {
    extract_handle_ptr(value, type_name, |_| Ok(()))
}

fn extract_handle_ptr(
    value: Unknown<'_>,
    type_name: &str,
    check: impl FnOnce(&Handle) -> anyhow::Result<()>,
) -> anyhow::Result<*mut c_void> {
    match value.get_type()? {
        ValueType::External => {
            let external = read_handle(value)?;
            external.retain_lease()?;
            anyhow::ensure!(
                !external.is_invalidated(),
                "The {type_name} handle refers to nothing: {}",
                external.ended_reason()
            );
            check(external)?;
            Ok(external.as_ptr())
        }
        ValueType::Null | ValueType::Undefined => Ok(std::ptr::null_mut()),
        other => anyhow::bail!(ArgumentTypeError(format!(
            "Expected a native handle for {type_name} type, got {}",
            type_description(other)
        ))),
    }
}

pub fn handle_to_unknown(env: &Env, handle: Handle) -> Result<Unknown<'_>> {
    let size_hint = handle.size_hint();
    External::new_with_size_hint(handle, size_hint).into_unknown(env)
}

pub fn js_null(env: &Env) -> Result<Unknown<'_>> {
    Null.into_unknown(env)
}

pub fn js_undefined(env: &Env) -> Result<Unknown<'_>> {
    ().into_unknown(env)
}

pub fn checked_array_length(length: usize) -> Result<u32> {
    u32::try_from(length)
        .ok()
        .filter(|&length| length <= MAX_JS_ARRAY_LENGTH)
        .ok_or_else(|| {
            Error::new(
                Status::InvalidArg,
                format!(
                    "An array of {length} elements exceeds the maximum JavaScript array length of {MAX_JS_ARRAY_LENGTH}"
                ),
            )
        })
}

/// Copies `len` bytes out of `data` into a fresh `Uint8Array`, the representation a byte array
/// reaches JavaScript as. The bytes are copied rather than viewed, so the result outlives whatever
/// owned the source memory.
///
/// # Safety
///
/// `data` must point at `len` readable bytes, or be null when `len` is zero.
pub unsafe fn js_byte_array(env: &Env, data: *const u8, len: usize) -> Result<Unknown<'_>> {
    let bytes = if len == 0 || data.is_null() {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(data, len) }
    };
    js_typed_array(env, TypedArrayType::Uint8, bytes.len(), bytes)
}

/// Copies `bytes`, which hold `len` elements of `kind`, into a fresh typed array of that kind.
/// Node allocates the copy as it allocates a `Buffer`, which fails with an error when the bytes
/// exceed the maximum typed array length or the memory cannot be allocated, where
/// `napi_create_arraybuffer` would end the process.
pub fn js_typed_array<'e>(
    env: &'e Env,
    kind: TypedArrayType,
    len: usize,
    bytes: &[u8],
) -> Result<Unknown<'e>> {
    let mut buffer = std::ptr::null_mut();
    check_status!(
        // SAFETY: `bytes` is a slice, so its pointer reaches `bytes.len()` readable bytes.
        unsafe {
            sys::napi_create_buffer_copy(
                env.raw(),
                bytes.len(),
                bytes.as_ptr().cast(),
                std::ptr::null_mut(),
                &raw mut buffer,
            )
        },
        "Failed to copy {} bytes into a buffer",
        bytes.len()
    )
    .map_err(|error| take_pending_exception(env, error))?;
    let mut array_buffer = std::ptr::null_mut();
    let mut byte_offset = 0;
    check_status!(
        // SAFETY: `buffer` is the `Buffer` N-API just created in this environment.
        unsafe {
            sys::napi_get_typedarray_info(
                env.raw(),
                buffer,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &raw mut array_buffer,
                &raw mut byte_offset,
            )
        },
        "Failed to read a buffer's array buffer"
    )?;
    let mut array = std::ptr::null_mut();
    check_status!(
        // SAFETY: `array_buffer` is an array buffer of this environment, and N-API checks that it
        // holds `len` elements of `kind` from `byte_offset`.
        unsafe {
            sys::napi_create_typedarray(
                env.raw(),
                kind.into(),
                len,
                array_buffer,
                byte_offset,
                &raw mut array,
            )
        },
        "Failed to create a typed array"
    )?;
    // SAFETY: `array` is the typed array N-API just created in this environment.
    unsafe { Unknown::from_napi_value(env.raw(), array) }
}

/// Turns an error that left an exception pending into one that carries the exception's message,
/// clearing the exception so that the failure reaches JavaScript like any other error of the call.
fn take_pending_exception(env: &Env, error: Error) -> Error {
    let mut pending = false;
    // SAFETY: `pending` is a valid slot for the flag N-API reports.
    let status = unsafe { sys::napi_is_exception_pending(env.raw(), &raw mut pending) };
    if status != sys::Status::napi_ok || !pending {
        return error;
    }
    let mut exception = std::ptr::null_mut();
    // SAFETY: `exception` is a valid slot for the value N-API hands over.
    let status = unsafe { sys::napi_get_and_clear_last_exception(env.raw(), &raw mut exception) };
    if status != sys::Status::napi_ok {
        return error;
    }
    // SAFETY: `exception` is the value N-API just handed over in this environment.
    let exception = unsafe { Unknown::from_raw_unchecked(env.raw(), exception) };
    exception
        .coerce_to_string()
        .and_then(|message| message.into_utf8()?.into_owned())
        .map_or(error, Error::from_reason)
}

pub fn js_array<'e>(env: &'e Env, items: Vec<Unknown<'e>>) -> Result<Unknown<'e>> {
    let length = checked_array_length(items.len())?;
    let mut js_array = env.create_array(length)?;
    for (index, item) in (0..length).zip(items) {
        js_array.set(index, item)?;
    }
    js_array.into_unknown(env)
}
