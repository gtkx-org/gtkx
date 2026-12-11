use std::ffi::c_void;

use napi::bindgen_prelude::TypedArrayType;

use crate::ffi::codec::{BigIntCodec, Codec, FloatCodec, IntegerCodec};
use crate::value::ViewKind;

#[derive(Debug, Clone, Copy)]
pub(super) enum ItemCodec {
    Integer(IntegerCodec),
    BigInt(BigIntCodec),
    Float(FloatCodec),
    Pointer,
    Bytes,
}

impl ItemCodec {
    pub(super) fn from_codec(item_codec: &Codec) -> Option<Self> {
        if item_codec.is_handle_backed() {
            return Some(Self::Pointer);
        }
        Some(match item_codec {
            Codec::Integer(kind) => Self::Integer(*kind),
            Codec::BigInt(kind) => Self::BigInt(*kind),
            Codec::Float(kind) => Self::Float(*kind),
            Codec::Bytes(_) => Self::Bytes,
            Codec::Array(_) | Codec::Buffer(_) => Self::Pointer,
            Codec::Object(_)
            | Codec::Boxed(_)
            | Codec::MatchInfo(_)
            | Codec::Struct(_)
            | Codec::Fundamental(_) => {
                unreachable!("handle-backed codecs are classified as pointers above")
            }
            Codec::Void(_) | Codec::HashTable(_) | Codec::Callback(_) | Codec::Ref(_) => {
                return None;
            }
        })
    }

    pub(super) fn is_byte(self) -> bool {
        matches!(self, Self::Integer(IntegerCodec::U8))
    }

    pub(super) fn accepts_buffer_view(self, view_kind: ViewKind) -> bool {
        match self {
            Self::Integer(kind) => matches!(
                (kind, view_kind),
                (IntegerCodec::I8, ViewKind::Int8)
                    | (IntegerCodec::U8, ViewKind::Uint8 | ViewKind::Uint8Clamped)
                    | (IntegerCodec::I16, ViewKind::Int16)
                    | (IntegerCodec::U16, ViewKind::Uint16)
                    | (IntegerCodec::I32, ViewKind::Int32)
                    | (IntegerCodec::U32, ViewKind::Uint32)
            ),
            Self::Float(FloatCodec::F32) => view_kind == ViewKind::Float32,
            Self::Float(FloatCodec::F64) => view_kind == ViewKind::Float64,
            Self::BigInt(kind) => matches!(
                (kind, view_kind),
                (BigIntCodec::I64 | BigIntCodec::I64Word, ViewKind::BigInt64)
                    | (BigIntCodec::U64 | BigIntCodec::U64Word, ViewKind::BigUint64)
            ),
            Self::Pointer | Self::Bytes => false,
        }
    }

    /// The kind of typed array an array of these elements reaches the runtime as, when they are
    /// numbers that every JavaScript number holds exactly.
    pub(super) fn number_view(self) -> Option<TypedArrayType> {
        match self {
            Self::Integer(IntegerCodec::I8) => Some(TypedArrayType::Int8),
            Self::Integer(IntegerCodec::U8) => Some(TypedArrayType::Uint8),
            Self::Integer(IntegerCodec::I16) => Some(TypedArrayType::Int16),
            Self::Integer(IntegerCodec::U16) => Some(TypedArrayType::Uint16),
            Self::Integer(IntegerCodec::I32) => Some(TypedArrayType::Int32),
            Self::Integer(IntegerCodec::U32) => Some(TypedArrayType::Uint32),
            Self::Float(FloatCodec::F32) => Some(TypedArrayType::Float32),
            Self::Float(FloatCodec::F64) => Some(TypedArrayType::Float64),
            Self::BigInt(_) | Self::Pointer | Self::Bytes => None,
        }
    }

    pub(super) fn element_size(self) -> usize {
        match self {
            Self::Integer(kind) => kind.byte_size(),
            Self::BigInt(kind) => kind.byte_size(),
            Self::Float(FloatCodec::F32) => size_of::<f32>(),
            Self::Float(FloatCodec::F64) => size_of::<f64>(),
            Self::Pointer | Self::Bytes => size_of::<*mut c_void>(),
        }
    }
}
