use std::ffi::c_void;

use napi::bindgen_prelude::*;
use napi::{Env, sys};

/// Node-API's `napi_float16_array`, which `napi-sys` does not declare.
const FLOAT16_ARRAY: sys::napi_typedarray_type = 11;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ViewKind {
    Int8,
    Uint8,
    Uint8Clamped,
    Int16,
    Uint16,
    Int32,
    Uint32,
    Float16,
    Float32,
    Float64,
    BigInt64,
    BigUint64,
    DataView,
}

impl TryFrom<sys::napi_typedarray_type> for ViewKind {
    type Error = Error;

    fn try_from(raw: sys::napi_typedarray_type) -> Result<Self> {
        match raw {
            sys::TypedarrayType::int8_array => Ok(Self::Int8),
            sys::TypedarrayType::uint8_array => Ok(Self::Uint8),
            sys::TypedarrayType::uint8_clamped_array => Ok(Self::Uint8Clamped),
            sys::TypedarrayType::int16_array => Ok(Self::Int16),
            sys::TypedarrayType::uint16_array => Ok(Self::Uint16),
            sys::TypedarrayType::int32_array => Ok(Self::Int32),
            sys::TypedarrayType::uint32_array => Ok(Self::Uint32),
            FLOAT16_ARRAY => Ok(Self::Float16),
            sys::TypedarrayType::float32_array => Ok(Self::Float32),
            sys::TypedarrayType::float64_array => Ok(Self::Float64),
            sys::TypedarrayType::bigint64_array => Ok(Self::BigInt64),
            sys::TypedarrayType::biguint64_array => Ok(Self::BigUint64),
            other => Err(Error::new(
                Status::InvalidArg,
                format!("Unsupported typed-array type tag: {other}"),
            )),
        }
    }
}

impl ViewKind {
    #[must_use]
    pub fn element_size(self) -> usize {
        match self {
            Self::Int8 | Self::Uint8 | Self::Uint8Clamped | Self::DataView => 1,
            Self::Int16 | Self::Uint16 | Self::Float16 => 2,
            Self::Int32 | Self::Uint32 | Self::Float32 => 4,
            Self::Float64 | Self::BigInt64 | Self::BigUint64 => 8,
        }
    }
}

impl std::fmt::Display for ViewKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let name = match self {
            Self::Int8 => "Int8Array",
            Self::Uint8 => "Uint8Array",
            Self::Uint8Clamped => "Uint8ClampedArray",
            Self::Int16 => "Int16Array",
            Self::Uint16 => "Uint16Array",
            Self::Int32 => "Int32Array",
            Self::Uint32 => "Uint32Array",
            Self::Float16 => "Float16Array",
            Self::Float32 => "Float32Array",
            Self::Float64 => "Float64Array",
            Self::BigInt64 => "BigInt64Array",
            Self::BigUint64 => "BigUint64Array",
            Self::DataView => "DataView",
        };
        write!(f, "{name}")
    }
}

#[derive(Debug, Clone, Copy)]
pub struct TypedView {
    value: sys::napi_value,
    ptr: *mut c_void,
    byte_length: usize,
    length: usize,
    kind: ViewKind,
    shared: bool,
}

impl TypedView {
    pub fn from_unknown(env: &Env, value: Unknown<'_>) -> Result<Option<Self>> {
        if value.is_typedarray()? {
            Ok(Some(Self::from_typed_array(env, &value)?))
        } else if value.is_dataview()? {
            Ok(Some(Self::from_data_view(env, &value)?))
        } else {
            Ok(None)
        }
    }

    /// The JavaScript view this describes, valid for as long as the handle scope it was read in.
    #[must_use]
    pub fn value(&self) -> sys::napi_value {
        self.value
    }

    #[must_use]
    pub fn ptr(&self) -> *mut c_void {
        self.ptr
    }

    #[must_use]
    pub fn byte_length(&self) -> usize {
        self.byte_length
    }

    /// Whether the view's memory belongs to a `SharedArrayBuffer`, which JavaScript can grow but never
    /// detach or shrink.
    #[must_use]
    pub fn is_shared(&self) -> bool {
        self.shared
    }

    #[must_use]
    pub fn length(&self) -> usize {
        self.length
    }

    #[must_use]
    pub fn kind(&self) -> ViewKind {
        self.kind
    }

    /// Copies the view's memory into elements of `T`, a number type that every bit pattern is a
    /// value of. The copy is a byte copy that forms no Rust reference to the view's memory, which
    /// another thread can write at the same time when it belongs to a `SharedArrayBuffer`, so a
    /// caller checks and uses the copy only.
    #[must_use]
    pub fn to_vec<T: Copy>(&self) -> Vec<T> {
        if self.ptr.is_null() {
            return Vec::new();
        }
        let length = self.byte_length / size_of::<T>();
        let mut copy = Vec::<T>::with_capacity(length);
        // SAFETY: the view holds `byte_length` bytes at `ptr`, which is not null, and stays
        // attached while no JavaScript runs; `copy` has room for `length` elements of
        // `size_of::<T>()` bytes each, which every bit pattern initializes, and does not overlap
        // the view.
        unsafe {
            std::ptr::copy_nonoverlapping(
                self.ptr.cast::<u8>().cast_const(),
                copy.as_mut_ptr().cast::<u8>(),
                length * size_of::<T>(),
            );
            copy.set_len(length);
        }
        copy
    }

    fn from_typed_array(env: &Env, value: &Unknown<'_>) -> Result<Self> {
        let mut raw_kind: sys::napi_typedarray_type = sys::TypedarrayType::int8_array;
        let mut length = 0usize;
        let mut data = std::ptr::null_mut();
        let mut array_buffer = std::ptr::null_mut();
        let mut byte_offset = 0usize;
        let status = unsafe {
            sys::napi_get_typedarray_info(
                env.raw(),
                value.raw(),
                &raw mut raw_kind,
                &raw mut length,
                &raw mut data,
                &raw mut array_buffer,
                &raw mut byte_offset,
            )
        };
        check_status!(status, "Failed to read typed-array info")?;
        let kind = ViewKind::try_from(raw_kind)?;
        let shared = Self::shared_backing(env, array_buffer)?;
        Ok(Self {
            value: value.raw(),
            ptr: data,
            byte_length: length * kind.element_size(),
            length,
            kind,
            shared,
        })
    }

    fn from_data_view(env: &Env, value: &Unknown<'_>) -> Result<Self> {
        let mut byte_length = 0usize;
        let mut data = std::ptr::null_mut();
        let mut array_buffer = std::ptr::null_mut();
        let mut byte_offset = 0usize;
        let status = unsafe {
            sys::napi_get_dataview_info(
                env.raw(),
                value.raw(),
                &raw mut byte_length,
                &raw mut data,
                &raw mut array_buffer,
                &raw mut byte_offset,
            )
        };
        check_status!(status, "Failed to read DataView info")?;
        let shared = Self::shared_backing(env, array_buffer)?;
        Ok(Self {
            value: value.raw(),
            ptr: data,
            byte_length,
            length: byte_length,
            kind: ViewKind::DataView,
            shared,
        })
    }

    /// Tells whether a view's buffer is a `SharedArrayBuffer`, refusing a detached `ArrayBuffer`.
    fn shared_backing(env: &Env, buffer: sys::napi_value) -> Result<bool> {
        let mut is_array_buffer = false;
        let status =
            unsafe { sys::napi_is_arraybuffer(env.raw(), buffer, &raw mut is_array_buffer) };
        check_status!(status, "Failed to inspect a view's backing buffer")?;
        if !is_array_buffer {
            return Ok(true);
        }
        let mut detached = false;
        let status =
            unsafe { sys::napi_is_detached_arraybuffer(env.raw(), buffer, &raw mut detached) };
        check_status!(status, "Failed to inspect a view's backing buffer")?;
        if detached {
            return Err(Error::new(
                Status::InvalidArg,
                "Detached ArrayBuffer views cannot cross the FFI boundary",
            ));
        }
        Ok(false)
    }
}
