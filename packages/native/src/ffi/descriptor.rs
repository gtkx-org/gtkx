use std::cell::Cell;

use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::bind::FunctionSignature;
use crate::ffi::codec::{
    ArrayBounds, ArrayCodec, ArrayKind, BigIntCodec, BoxedCodec, BoxedTypeSource, BufferCodec,
    BytesCodec, CallbackCodec, CallbackReleasePolicy, CallbackScope, Codec, DestroyNotifyKind,
    ElementOwnership, Encoder, FloatCodec, FundamentalCodec, Giving, HashTableCodec, IntegerCodec,
    Lending, MatchInfoCodec, ObjectCodec, Ownership, RefCodec, StringLength, StructCodec,
    VoidCodec,
};
use crate::ffi::lifecycle::{
    FunctionResolver, RecordConverter, RecordConverterOptions, TypeResolver,
};
use crate::ffi::match_info::MatchInfoPlan;
use crate::handle::{Access, TypeName};

const MAX_DESCRIPTOR_DEPTH: u32 = 32;

#[derive(Debug)]
pub struct NestedDescriptor(pub Box<Descriptor>);

#[derive(Debug)]
pub struct Descriptors(pub Vec<Descriptor>);

struct DepthGuard;

thread_local! {
    static DESCRIPTOR_DEPTH: Cell<u32> = const { Cell::new(0) };
}

impl DepthGuard {
    fn enter() -> Result<Self> {
        let depth = DESCRIPTOR_DEPTH.get();
        if depth >= MAX_DESCRIPTOR_DEPTH {
            return Err(Error::new(
                Status::InvalidArg,
                format!("Descriptor nesting exceeds the maximum depth of {MAX_DESCRIPTOR_DEPTH}"),
            ));
        }
        DESCRIPTOR_DEPTH.set(depth + 1);
        Ok(Self)
    }
}

impl Drop for DepthGuard {
    fn drop(&mut self) {
        DESCRIPTOR_DEPTH.set(DESCRIPTOR_DEPTH.get().saturating_sub(1));
    }
}

impl FromNapiValue for NestedDescriptor {
    unsafe fn from_napi_value(env: sys::napi_env, napi_val: sys::napi_value) -> Result<Self> {
        let _guard = DepthGuard::enter()?;

        Ok(Self(Box::new(unsafe {
            Descriptor::from_napi_value(env, napi_val)?
        })))
    }
}

impl FromNapiValue for Descriptors {
    unsafe fn from_napi_value(env: sys::napi_env, napi_val: sys::napi_value) -> Result<Self> {
        let _guard = DepthGuard::enter()?;

        Ok(Self(unsafe {
            Vec::<Descriptor>::from_napi_value(env, napi_val)?
        }))
    }
}

fn byte_capacity(length: Option<i64>) -> Result<Option<usize>> {
    let Some(length) = length else {
        return Ok(None);
    };

    usize::try_from(length).map(Some).map_err(|_| {
        Error::new(
            Status::InvalidArg,
            format!("A string length must not be negative, got {length}"),
        )
    })
}

/// The access a view read through a record descriptor gets, and that the descriptor's parameter
/// accepts: `const` where the library declares the record so.
fn view_access(is_const: Option<bool>) -> Access {
    if is_const.unwrap_or(false) {
        Access::Const
    } else {
        Access::Readonly
    }
}

/// What a call receives when it takes a boxed value over.
fn boxed_giving(is_handed_over: Option<bool>) -> Giving {
    if is_handed_over == Some(true) {
        Giving::Instance
    } else {
        Giving::Copy
    }
}

/// How a callback is lent a boxed record: a `GError`, a `GdkEventSequence`, whose copy is the same
/// pointer, and a reference-counted record are copied, save one its descriptor marks writable only while unique, as bindings mark a mini object a
/// virtual method receives, a callback one its caller writes to meanwhile and any callback a
/// `GstQuery`, which is borrowed while the callback holds its only reference, and any other record
/// is borrowed.
fn boxed_lending(
    type_name: &str,
    is_ref_counted: Option<bool>,
    is_writable_when_unique: Option<bool>,
    is_const: Option<bool>,
) -> Lending {
    if matches!(type_name, "GError" | "GdkEventSequence") {
        Lending::Copy
    } else if !is_ref_counted.unwrap_or(false) {
        Lending::Borrow
    } else if !is_writable_when_unique.unwrap_or(false) {
        Lending::Copy
    } else if is_const.unwrap_or(false) {
        Lending::BorrowUniqueReadonly
    } else {
        Lending::BorrowUnique
    }
}

fn record_abi_fields(
    fields: Option<Descriptors>,
    size: Option<u32>,
    ownership: Ownership,
    caller_allocated: bool,
) -> Result<Option<Vec<Codec>>> {
    let Some(fields) = fields else {
        return Ok(None);
    };
    let invalid = |message: &str| Error::new(Status::InvalidArg, message);
    let size = size
        .filter(|&size| size > 0)
        .ok_or_else(|| invalid("A record passed by value requires a positive native size"))?;
    if !ownership.is_borrowed() || caller_allocated {
        return Err(invalid(
            "A record passed by value requires borrowed input ownership",
        ));
    }
    let fields = fields
        .0
        .into_iter()
        .map(Descriptor::into_codec)
        .collect::<Result<Vec<_>>>()?;
    if fields.is_empty()
        || !fields.iter().all(|field| {
            matches!(
                field,
                Codec::Integer(_) | Codec::BigInt(_) | Codec::Float(_) | Codec::Buffer(_)
            )
        })
    {
        return Err(invalid(
            "Record ABI fields must describe nonempty scalar or pointer storage",
        ));
    }
    let mut layout = libffi::middle::Type::structure(fields.iter().map(Encoder::libffi_type));
    layout
        .struct_offsets(libffi::low::ffi_abi_FFI_DEFAULT_ABI)
        .map_err(|_| invalid("libffi cannot lay out the record ABI fields"))?;
    let native_size = unsafe { (*layout.as_raw_ptr()).size };
    if native_size != size as usize {
        return Err(Error::new(
            Status::InvalidArg,
            format!(
                "Record ABI layout occupies {native_size} bytes, but its native size is {size}"
            ),
        ));
    }
    Ok(Some(fields))
}

/// Describes how a single native value (a function argument, a return value, or a struct field)
/// is marshalled between JavaScript and C. The `kind` field selects the variant.
#[napi(
    discriminant = "kind",
    discriminant_case = "camelCase",
    object_to_js = false
)]
#[derive(Debug)]
pub enum Descriptor {
    Int8,
    Uint8,
    Int16,
    Uint16,
    Int32,
    Uint32,
    Bigint64 {
        is_direct_word: bool,
    },
    Biguint64 {
        is_direct_word: bool,
        /// The value is a `GType`, so it encodes only as 0 or the id of a registered type.
        is_type: Option<bool>,
    },
    Float32,
    Float64,
    Bytes {
        ownership: Ownership,
        length: Option<i64>,
        /// The arguments that hold the length of the string, which a call checks against it.
        lengths: Option<Vec<StringLength>>,
        /// The bytes are text the runtime decodes, so a result reaches it as an offset into the
        /// buffer `init` returns rather than as a `Uint8Array`.
        is_text: Option<bool>,
    },
    Object {
        ownership: Ownership,
        is_call_scoped: bool,
        /// A callback returns the object with a floating reference, which its C caller sinks. A
        /// received object needs no mark, since a floating reference it has is always sunk.
        is_floating: Option<bool>,
        #[napi(ts_type = "() => bigint")]
        type_resolver: Option<TypeResolver>,
    },
    Void,
    /// An opaque pointer: a typed array's memory, a native handle, or null. With full ownership a
    /// decoded handle owns its instance, and an encoded one must: the callee takes the instance
    /// over and the handle ends, so a lent handle or a typed array is refused.
    Buffer {
        ownership: Ownership,
        /// The name a library gives the pointer type, such as `Gst.ClockID`. A handle decoded
        /// through the descriptor has it, and an encoded value must be a handle that has
        /// it.
        name: Option<String>,
    },
    /// A `GMatchInfo` whose subject is retained in a private boxed holder. The optional index
    /// refers to an enclosing outbound call's buffer argument, including in callback descriptors.
    /// Inputs must be borrowed; full ownership is supported for received values only.
    /// Array and hash table elements cannot use this descriptor.
    MatchInfo {
        ownership: Ownership,
        subject_arg_index: Option<u32>,
    },
    Boxed {
        ownership: Ownership,
        type_name: String,
        #[napi(ts_type = "() => bigint")]
        type_resolver: TypeResolver,
        has_type_getter: bool,
        #[napi(ts_type = "() => ExternalObject<Handle>")]
        free_resolver: Option<FunctionResolver>,
        is_caller_allocated: bool,
        /// The record's layout size, which bounds field access through a decoded value.
        size: Option<u32>,
        is_inline: bool,
        is_value_safe: bool,
        /// Copying an instance references it rather than duplicating it, so a callback may keep one
        /// it is lent.
        is_ref_counted: Option<bool>,
        /// The instance is writable only while a single reference to it exists, as a
        /// `GstMiniObject` is, so a callback borrows one it is lent instead of taking a reference,
        /// even when it is reference counted, and so does a call made on an instance lent to a
        /// callback for one it returns without transferring it. Bindings set it where a virtual
        /// method receives a mini object, or a callback one its caller writes to meanwhile, so
        /// that it still can, and where any callback receives a `GstQuery` or a method returns
        /// one, so that the callback can answer it.
        is_writable_when_unique: Option<bool>,
        /// The library declares the record `const` where the descriptor is used: a view of it is
        /// read-only, and a parameter that takes the record without `const` refuses such a view.
        is_const: Option<bool>,
        /// A call given the record with full ownership takes over the reference the handle owns
        /// instead of one of its own, because it needs the only reference there is. The handle
        /// ends, so every later use of it throws.
        is_handed_over: Option<bool>,
        /// Native field layout for a record passed by value as a function input.
        #[napi(ts_type = "Array<Descriptor>")]
        abi_fields: Option<Descriptors>,
    },
    Struct {
        ownership: Ownership,
        /// The name the library gives the record, which a handle of another declared type does not
        /// pass for. A struct without one takes any handle.
        type_name: Option<String>,
        /// The record's layout size, which bounds field access through a decoded value. A record
        /// whose layout is also value safe is copied byte for byte instead of borrowed.
        size: Option<u32>,
        is_caller_allocated: bool,
        is_inline: bool,
        #[napi(ts_type = "() => ExternalObject<Handle>")]
        copy_resolver: Option<FunctionResolver>,
        #[napi(ts_type = "() => ExternalObject<Handle>")]
        free_resolver: Option<FunctionResolver>,
        copy_converter: Option<RecordConverterOptions>,
        is_value_safe: bool,
        /// The library declares the record `const` where the descriptor is used: a view of it is
        /// read-only, and a parameter that takes the record without `const` refuses such a view.
        is_const: Option<bool>,
        /// Native field layout for a record passed by value as a function input.
        #[napi(ts_type = "Array<Descriptor>")]
        abi_fields: Option<Descriptors>,
    },
    Fundamental {
        ownership: Ownership,
        #[napi(ts_type = "() => ExternalObject<Handle>")]
        ref_resolver: Option<FunctionResolver>,
        #[napi(ts_type = "() => ExternalObject<Handle>")]
        unref_resolver: Option<FunctionResolver>,
        unref_label: String,
        is_caller_allocated: bool,
        is_inline: bool,
        is_value_safe: bool,
        /// The declared type, whose instance size bounds field access through a decoded value.
        #[napi(ts_type = "() => bigint")]
        type_resolver: Option<TypeResolver>,
    },
    Array {
        #[napi(ts_type = "Descriptor")]
        item_descriptor: NestedDescriptor,
        array_kind: ArrayKind,
        ownership: Ownership,
        element_ownership: ElementOwnership,
        base_param_index: Option<u32>,
        size_param_index: Option<u32>,
        fixed_size: Option<u32>,
        element_size: Option<u32>,
        is_bytes: bool,
        is_caller_allocated: bool,
        is_zero_terminated: bool,
    },
    Hashtable {
        #[napi(ts_type = "Descriptor")]
        key_descriptor: NestedDescriptor,
        #[napi(ts_type = "Descriptor")]
        value_descriptor: NestedDescriptor,
        ownership: Ownership,
    },
    Callback {
        #[napi(ts_type = "ExternalObject<FunctionSignature>")]
        signature: FunctionSignature,
        has_destroy: bool,
        destroy_kind: DestroyNotifyKind,
        has_user_data: bool,
        scope: CallbackScope,
        release_with_completion: bool,
        /// The C function a call runs in its place when it is skipped instead of running
        /// JavaScript, which has the callback's signature and takes over its arguments.
        #[napi(ts_type = "() => ExternalObject<Handle>")]
        fallback_resolver: Option<FunctionResolver>,
    },
    Ref {
        #[napi(ts_type = "Descriptor")]
        inner_descriptor: NestedDescriptor,
        inout: bool,
    },
}

fn callback_lifetime(
    scope: &CallbackScope,
    has_destroy: bool,
    has_user_data: bool,
    release_with_completion: bool,
) -> Result<CallbackReleasePolicy> {
    if *scope == CallbackScope::Notified && !has_destroy {
        return Err(Error::new(
            Status::InvalidArg,
            "A notified callback requires a destroy notifier",
        ));
    }
    if release_with_completion
        && (*scope != CallbackScope::Forever || has_destroy || !has_user_data)
    {
        return Err(Error::new(
            Status::InvalidArg,
            "A completion-tied callback requires retained scope, user data and no destroy notifier",
        ));
    }
    let policy = if release_with_completion {
        CallbackReleasePolicy::AsyncCompletion
    } else {
        CallbackReleasePolicy::Scope
    };
    Ok(policy)
}

impl NestedDescriptor {
    fn into_codec(self) -> Result<Box<Codec>> {
        Ok(Box::new((*self.0).into_codec()?))
    }

    fn into_hash_table_key(self) -> Result<Box<Codec>> {
        let codec = self.into_container_item()?;
        if matches!(codec.as_ref(), Codec::BigInt(kind) if !kind.is_direct_word()) {
            return Err(Error::new(
                Status::InvalidArg,
                "BigInt GHashTable keys have no supported storage contract",
            ));
        }
        Ok(codec)
    }

    fn into_container_item(self) -> Result<Box<Codec>> {
        let codec = self.into_codec()?;
        if MatchInfoPlan::contains(&codec) {
            return Err(Error::new(
                Status::InvalidArg,
                "MatchInfo cannot be used in array or hash table descriptors",
            ));
        }
        Ok(codec)
    }
}

impl Descriptor {
    pub fn into_codec(self) -> Result<Codec> {
        Ok(match self {
            Self::Int8 => Codec::Integer(IntegerCodec::I8),
            Self::Uint8 => Codec::Integer(IntegerCodec::U8),
            Self::Int16 => Codec::Integer(IntegerCodec::I16),
            Self::Uint16 => Codec::Integer(IntegerCodec::U16),
            Self::Int32 => Codec::Integer(IntegerCodec::I32),
            Self::Uint32 => Codec::Integer(IntegerCodec::U32),
            Self::Bigint64 { is_direct_word } => Codec::BigInt(if is_direct_word {
                BigIntCodec::I64Word
            } else {
                BigIntCodec::I64
            }),
            Self::Biguint64 {
                is_direct_word,
                is_type,
            } => Codec::BigInt(match (is_type == Some(true), is_direct_word) {
                (true, _) => BigIntCodec::Type,
                (false, true) => BigIntCodec::U64Word,
                (false, false) => BigIntCodec::U64,
            }),
            Self::Float32 => Codec::Float(FloatCodec::F32),
            Self::Float64 => Codec::Float(FloatCodec::F64),
            Self::Void => Codec::Void(VoidCodec),
            Self::Buffer { ownership, name } => Codec::Buffer(BufferCodec {
                ownership,
                name: name.as_deref().map(TypeName::intern),
            }),
            Self::MatchInfo {
                ownership,
                subject_arg_index,
            } => Codec::MatchInfo(MatchInfoCodec {
                ownership,
                subject_arg_index: subject_arg_index.map(|index| index as usize),
            }),
            Self::Bytes {
                ownership,
                length,
                lengths,
                is_text,
            } => Codec::Bytes(BytesCodec {
                ownership,
                length: byte_capacity(length)?,
                lengths: lengths.unwrap_or_default().into(),
                is_text: is_text.unwrap_or(false),
            }),
            Self::Object {
                ownership,
                is_call_scoped,
                is_floating,
                type_resolver,
            } => Codec::Object(ObjectCodec::new(
                ownership,
                is_call_scoped,
                is_floating.unwrap_or(false),
                type_resolver,
            )),
            other => other.into_instance_codec()?,
        })
    }

    /// Builds the codec of a descriptor whose value is an instance somebody owns, which the
    /// descriptor gives the copy and release functions of.
    fn into_instance_codec(self) -> Result<Codec> {
        Ok(match self {
            Self::Boxed {
                ownership,
                type_name,
                type_resolver,
                has_type_getter,
                free_resolver,
                is_caller_allocated,
                size,
                is_inline,
                is_value_safe,
                is_ref_counted,
                is_writable_when_unique,
                is_const,
                is_handed_over,
                abi_fields,
            } => {
                let lending = boxed_lending(
                    &type_name,
                    is_ref_counted,
                    is_writable_when_unique,
                    is_const,
                );

                Codec::Boxed(BoxedCodec {
                    ownership,
                    lending,
                    giving: boxed_giving(is_handed_over),
                    view_access: if lending == Lending::Borrow {
                        view_access(is_const)
                    } else {
                        Access::Readonly
                    },
                    type_name,
                    type_resolver,
                    type_source: if has_type_getter {
                        BoxedTypeSource::TypeGetter
                    } else {
                        BoxedTypeSource::RegisteredName
                    },
                    free_resolver,
                    caller_allocated: is_caller_allocated,
                    size: size.map(|n| n as usize),
                    inline: is_inline,
                    value_safe: is_value_safe,
                    abi_fields: record_abi_fields(
                        abi_fields,
                        size,
                        ownership,
                        is_caller_allocated,
                    )?,
                })
            }
            Self::Struct {
                ownership,
                type_name,
                size,
                is_caller_allocated,
                is_inline,
                copy_resolver,
                free_resolver,
                copy_converter,
                is_value_safe,
                is_const,
                abi_fields,
            } => Codec::Struct(StructCodec {
                ownership,
                type_name: type_name.as_deref().map(TypeName::intern),
                size: size.map(|n| n as usize),
                caller_allocated: is_caller_allocated,
                inline: is_inline,
                copy_resolver,
                free_resolver,
                copy_converter: copy_converter.map(RecordConverter::new).transpose()?,
                value_safe: is_value_safe,
                view_access: view_access(is_const),
                abi_fields: record_abi_fields(abi_fields, size, ownership, is_caller_allocated)?,
            }),
            Self::Fundamental {
                ownership,
                ref_resolver,
                unref_resolver,
                unref_label,
                is_caller_allocated,
                is_inline,
                is_value_safe,
                type_resolver,
            } => Codec::Fundamental(FundamentalCodec {
                ownership,
                ref_resolver,
                unref_resolver,
                unref_label,
                caller_allocated: is_caller_allocated,
                inline: is_inline,
                value_safe: is_value_safe,
                type_resolver,
            }),
            nested => nested.into_nested_codec()?,
        })
    }

    fn into_nested_codec(self) -> Result<Codec> {
        Ok(match self {
            Self::Array {
                item_descriptor,
                array_kind,
                ownership,
                element_ownership,
                base_param_index,
                size_param_index,
                fixed_size,
                element_size,
                is_bytes,
                is_caller_allocated,
                is_zero_terminated,
            } => {
                let mut codec = ArrayCodec::new(
                    item_descriptor.into_container_item()?,
                    array_kind,
                    ownership,
                    ArrayBounds {
                        base_param_index,
                        size_param_index,
                        fixed_size,
                    },
                    element_size.map(|n| n as usize),
                    is_bytes,
                    element_ownership,
                )
                .map_err(|error| Error::from_reason(error.to_string()))?;
                if is_zero_terminated {
                    codec = codec.zero_terminated();
                }
                if is_caller_allocated {
                    codec = codec
                        .caller_allocated()
                        .map_err(|error| Error::from_reason(error.to_string()))?;
                }
                Codec::Array(codec)
            }
            Self::Hashtable {
                key_descriptor,
                value_descriptor,
                ownership,
            } => Codec::HashTable(HashTableCodec {
                key_codec: key_descriptor.into_hash_table_key()?,
                value_codec: value_descriptor.into_container_item()?,
                ownership,
            }),
            Self::Callback {
                signature,
                has_destroy,
                destroy_kind,
                has_user_data,
                scope,
                release_with_completion,
                fallback_resolver,
            } => {
                let release_policy =
                    callback_lifetime(&scope, has_destroy, has_user_data, release_with_completion)?;
                Codec::Callback(CallbackCodec {
                    signature,
                    has_destroy,
                    destroy_kind,
                    has_user_data,
                    scope,
                    release_policy,
                    fallback_resolver,
                })
            }
            Self::Ref {
                inner_descriptor,
                inout,
            } => Codec::Ref(RefCodec::new(*inner_descriptor.into_codec()?, inout)?),
            _ => unreachable!("descriptors without nested descriptors are handled by into_codec"),
        })
    }
}
