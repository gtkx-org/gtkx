use std::ffi::c_void;

use crate::handle::{Handle, NULL_HANDLE};

pub mod add_wrapper_handler;
pub mod alloc;
pub mod bind;
pub mod call;
pub mod closure;
pub mod defer_finalization;
pub mod descriptor;
pub mod external_memory;
pub mod field;
pub mod function;
pub mod fundamental_identity;
pub mod get_type;
pub mod get_wrapper;
pub mod init;
pub mod new_object;
pub mod quit;
pub mod read;
pub mod reference;
pub mod register_class;
pub mod release;
pub mod retain_wrapper;
pub mod set_wrapper;
pub mod set_wrapper_borrow;
pub mod signal;
pub mod type_class;
pub mod value_pointer;
pub mod vtable;
pub mod write;

macro_rules! handle_newtype {
    ($name:ident, $ptr:ty, $size:expr) => {
        pub struct $name {
            ptr: $ptr,
            _lease: Option<glib::Object>,
        }

        impl ::napi::bindgen_prelude::FromNapiValue for $name {
            unsafe fn from_napi_value(
                env: ::napi::sys::napi_env,
                napi_val: ::napi::sys::napi_value,
            ) -> ::napi::Result<Self> {
                let external = $crate::value::read_handle(unsafe {
                    ::napi::bindgen_prelude::Unknown::from_napi_value(env, napi_val)?
                })?;
                let _scope = $crate::handle::LeaseScope::open();
                let lease =
                    $crate::api::native_result(stringify!($name), external.acquire_lease())?;
                Ok(Self {
                    ptr: $crate::api::handle_memory_range(external, 0, $size, stringify!($name))?
                        .cast(),
                    _lease: lease,
                })
            }
        }
    };
}
pub(crate) use handle_newtype;

pub(crate) fn native_result<T>(context: &str, result: anyhow::Result<T>) -> napi::Result<T> {
    result.map_err(|error| {
        napi::Error::new(
            napi::Status::GenericFailure,
            format!("Error during {context}: {error:#}"),
        )
    })
}

/// The address of the memory a handle stands for, rejecting both a handle whose borrow has ended
/// and one that points at nothing, so that neither is turned into an address to read or write.
pub(crate) fn handle_memory_ptr(handle: &Handle, label: &str) -> napi::Result<*mut c_void> {
    native_result(label, handle.retain_lease())?;
    if handle.class() == crate::handle::HandleClass::Function {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label}: a native function is not data memory"),
        ));
    }
    if handle.is_invalidated() {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!(
                "{label}: the handle refers to nothing, {}",
                handle.ended_reason()
            ),
        ));
    }

    let ptr = handle.as_ptr();

    if ptr.is_null() {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label}: {NULL_HANDLE}"),
        ));
    }

    Ok(ptr)
}

/// The bytes a field of `codec` occupies, rejecting a field stored inline whose size its descriptor
/// does not declare, since nothing then bounds the memory the field spans.
pub(crate) fn field_size(codec: &crate::ffi::codec::Codec, label: &str) -> napi::Result<usize> {
    codec.field_size().ok_or_else(|| {
        napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label}: the descriptor of a field stored inline must declare its size"),
        )
    })
}

pub(crate) fn handle_memory_range(
    handle: &Handle,
    offset: usize,
    size: usize,
    label: &str,
) -> napi::Result<*mut c_void> {
    handle
        .check_range(offset, size)
        .map_err(|error| napi::Error::new(napi::Status::InvalidArg, format!("{label}: {error}")))?;

    Ok(handle_memory_ptr(handle, label)?.wrapping_byte_add(offset))
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub(crate) fn byte_count_from_f64(value: f64, label: &str) -> napi::Result<usize> {
    const MAX_EXACT_INTEGER: f64 = 9_007_199_254_740_992.0;

    if value.fract() != 0.0 || !(0.0..=MAX_EXACT_INTEGER).contains(&value) {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} must be a whole byte count in 0..=2^53, got {value}"),
        ));
    }

    Ok(value as usize)
}

pub(crate) fn type_from_bigint(
    value: &napi::bindgen_prelude::BigInt,
    label: &str,
) -> napi::Result<glib::Type> {
    use glib::translate::FromGlib as _;

    let (_, type_value, lossless) = value.get_u64();
    if !lossless {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} type exceeds the 64-bit type range"),
        ));
    }
    let Ok(gtype) = glib::ffi::GType::try_from(type_value) else {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} type exceeds the platform type range"),
        ));
    };
    let type_ = unsafe { glib::Type::from_glib(gtype) };
    if !type_.is_valid() {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} type must be non-zero"),
        ));
    }
    if is_unregistered_fundamental(gtype) {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} type {type_value} names no registered type"),
        ));
    }
    Ok(type_)
}

/// Whether the value sits in the fundamental range yet names no registered type. That range is
/// indexed through a static table, so asking for the name is safe and answers null for a slot
/// nothing claimed. Above the range a `GType` *is* a pointer to a type node that is dereferenced
/// without checking, so nothing can be asked of it safely.
fn is_unregistered_fundamental(gtype: glib::ffi::GType) -> bool {
    const FUNDAMENTAL_MAX: glib::ffi::GType = 255 << 2;

    gtype <= FUNDAMENTAL_MAX && unsafe { glib::gobject_ffi::g_type_name(gtype) }.is_null()
}
