use std::borrow::Cow;
use std::ffi::c_void;

use anyhow::bail;
use enum_dispatch::enum_dispatch;
use libffi::middle as libffi;
use napi::Env;
use napi::bindgen_prelude::{ToNapiValue as _, Unknown};
use napi_derive::napi;

use crate::handle::{DeclaredType, Handle};
use crate::{ffi, value};

mod admission;
mod array;
mod bigint;
mod boxed;
mod buffer;
mod bytes;
mod callback;
mod fundamental;
mod hashtable;
mod match_info;
mod numeric;
mod object;
mod prelude;
mod r#ref;
mod r#struct;
mod view_lending;
mod void;

pub(crate) use admission::{
    empty_array_arguments, validate_call_signature, validate_callback_signature,
};
pub use array::{ArrayBounds, ArrayCodec, ArrayKind, ElementOwnership};
pub(crate) use array::{ArrayCount, ArrayRelease, CountedArray};
pub use bigint::BigIntCodec;
pub use boxed::{BoxedCodec, BoxedTypeSource, Giving, Lending};
pub use buffer::BufferCodec;
pub use bytes::{
    BytesCodec, StringLength, StringLengthUnit, WholeString, bytes_to_glib_full, read_bytes,
};
pub use callback::{CallbackCodec, CallbackScope, DestroyNotifyKind};
pub(crate) use callback::{CallbackReleasePolicy, validate_callback_outputs};
pub use fundamental::FundamentalCodec;
pub use hashtable::{HashTableCodec, HashTableEntryCodec};
pub use match_info::MatchInfoCodec;
pub use numeric::{FloatCodec, IntegerCodec};
pub use object::ObjectCodec;
pub(crate) use object::{
    acquire_construction_ref, release_construction_ref, tracked_gobject_value,
};
pub use r#ref::RefCodec;
pub use r#struct::StructCodec;
pub(crate) use view_lending::{
    ViewAccess, ViewScope, keep_lent_originals, lends_javascript_memory,
};
pub use void::VoidCodec;

/// A call refused because a length it would pass does not fit the memory it describes, thrown to
/// JavaScript as a `RangeError`.
#[derive(Debug)]
pub(crate) struct ArgumentRangeError(pub(crate) String);

impl std::fmt::Display for ArgumentRangeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ArgumentRangeError {}

/// A value refused because it is not of the type its parameter or field takes, such as an instance
/// of another class or `null` where a value is required, thrown to JavaScript as a `TypeError`.
#[derive(Debug)]
pub(crate) struct ArgumentTypeError(pub(crate) String);

impl std::fmt::Display for ArgumentTypeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ArgumentTypeError {}

/// Ownership transfer mode for a marshalled value: `borrowed` leaves the native side owning it,
/// `full` transfers ownership (and the responsibility to free it) across the FFI boundary.
#[napi(string_enum = "lowercase")]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Ownership {
    #[default]
    Borrowed,
    Full,
}

impl std::fmt::Display for Ownership {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Borrowed => "borrowed",
            Self::Full => "full",
        })
    }
}

impl Ownership {
    #[inline]
    #[must_use]
    pub fn is_full(self) -> bool {
        matches!(self, Self::Full)
    }

    #[inline]
    #[must_use]
    pub fn is_borrowed(self) -> bool {
        matches!(self, Self::Borrowed)
    }
}

#[derive(Debug, Clone, Copy)]
pub enum ReadSource<'a> {
    Call(&'a ffi::Stash),
    Slot(*const c_void, &'a str),
    Value(*mut c_void, &'a str),
}

#[derive(Debug, Clone, Copy)]
pub struct ReadCtx<'a> {
    pub source: ReadSource<'a>,
    pub transfer: Ownership,
    pub lent: bool,
}

impl<'a> ReadCtx<'a> {
    #[must_use]
    pub fn call(stash: &'a ffi::Stash) -> Self {
        Self {
            source: ReadSource::Call(stash),
            transfer: Ownership::Borrowed,
            lent: false,
        }
    }

    #[must_use]
    pub fn slot(ptr: *const c_void, context: &'a str) -> Self {
        Self {
            source: ReadSource::Slot(ptr, context),
            transfer: Ownership::Borrowed,
            lent: false,
        }
    }

    #[must_use]
    pub fn value(ptr: *mut c_void, context: &'a str) -> Self {
        Self {
            source: ReadSource::Value(ptr, context),
            transfer: Ownership::Borrowed,
            lent: false,
        }
    }

    #[must_use]
    pub fn with_transfer(self, transfer: Ownership) -> Self {
        Self { transfer, ..self }
    }

    /// Marks the memory as lent by the caller for the length of a single call, the way a C caller
    /// passes an argument to a callback. A codec that can give JavaScript the caller's own instance
    /// rather than a copy does so for a lent read, so that writes reach what the caller reads back.
    #[must_use]
    pub fn lent(self) -> Self {
        Self { lent: true, ..self }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SlotInit {
    Initialized,
    Uninitialized,
}

impl SlotInit {
    #[inline]
    #[must_use]
    pub fn is_initialized(self) -> bool {
        matches!(self, Self::Initialized)
    }
}

#[enum_dispatch]
pub trait Encoder {
    fn encode(&self, _env: &Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        let ptr = self.checked_handle_ptr(value, self.object_ptr_context(), |handle| {
            self.check_argument(handle)
        })?;
        if let Some((_, size)) = self.value_layout() {
            anyhow::ensure!(
                !ptr.is_null(),
                ArgumentTypeError("A record passed by value cannot be null".to_owned())
            );
            value::handle_ptr_checked(value, "Record value", |handle| handle.check_range(0, size))?;
            return Ok(ffi::Stash::Inline(ptr));
        }
        if ptr.is_null() {
            return Ok(ffi::Stash::Ptr(ptr));
        }
        let release = self.transfer_release()?;
        let transferred = unsafe { self.transfer_argument(value, ptr)? };
        match release {
            Some(release) if !transferred.is_null() => {
                Ok(prelude::full_transfer_stash(transferred, release))
            }
            _ => Ok(ffi::Stash::Ptr(transferred)),
        }
    }

    fn encode_owned(&self, env: &Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        self.encode(env, value)
    }

    fn object_ptr_context(&self) -> &'static str {
        "object"
    }

    /// Rejects a handle that does not reference an instance of the type this codec marshals. The
    /// default accepts anything, for a codec whose value has no type of its own.
    fn check_instance(&self, _handle: &Handle) -> anyhow::Result<()> {
        Ok(())
    }

    /// Rejects a handle the parameter cannot take, though it references an instance of the right
    /// type. The default accepts every handle.
    fn check_argument(&self, _handle: &Handle) -> anyhow::Result<()> {
        Ok(())
    }

    fn checked_handle_ptr<C>(
        &self,
        value: Unknown<'_>,
        context: &str,
        check: C,
    ) -> anyhow::Result<*mut c_void>
    where
        C: FnOnce(&Handle) -> anyhow::Result<()>,
    {
        value::handle_ptr_checked(value, context, |handle| {
            self.check_instance(handle)?;
            check(handle)
        })
    }

    fn owned_release(&self) -> anyhow::Result<Option<ffi::ReleaseKind>> {
        Ok(None)
    }

    fn transfer_release(&self) -> anyhow::Result<Option<ffi::ReleaseKind>> {
        self.owned_release()
    }

    fn value_layout(&self) -> Option<(&[Codec], usize)> {
        None
    }

    fn libffi_type(&self) -> libffi::Type {
        self.value_layout()
            .map_or_else(libffi::Type::pointer, |(fields, _)| {
                libffi::Type::structure(fields.iter().map(Encoder::libffi_type))
            })
    }

    fn append_ffi_arg_types(&self, types: &mut Vec<libffi::Type>) {
        types.push(self.libffi_type());
    }

    fn call_cif(
        &self,
        cif: &libffi::Cif,
        ptr: libffi::CodePtr,
        args: &[libffi::Arg<'_>],
    ) -> anyhow::Result<ffi::Stash> {
        Ok(ffi::Stash::Ptr(unsafe {
            cif.call::<*mut c_void>(ptr, args)
        }))
    }

    /// The instance a call takes over for the argument `value`: a reference or copy of the callee's
    /// own, unless the codec transfers the one the argument's handle owns.
    ///
    /// # Safety
    ///
    /// `ptr` must be the pointer `value` holds, which must meet the requirements
    /// [`Encoder::ref_for_transfer`] states.
    unsafe fn transfer_argument(
        &self,
        _value: Unknown<'_>,
        ptr: *mut c_void,
    ) -> anyhow::Result<*mut c_void> {
        // SAFETY: as for this function.
        unsafe { self.ref_for_transfer(ptr) }
    }

    /// # Safety
    ///
    /// `ptr` must be null or a live pointer to an instance of the type this codec describes, so
    /// that the reference/copy operation the concrete codec performs (`g_object_ref`,
    /// `g_boxed_copy`, a fundamental `ref` function, ...) is the correct one for it. The returned
    /// pointer is fully owned and must be released with the matching free function.
    unsafe fn ref_for_transfer(&self, ptr: *mut c_void) -> anyhow::Result<*mut c_void> {
        Ok(ptr)
    }
}

#[enum_dispatch]
pub trait Decoder {
    /// # Safety
    ///
    /// Any pointer in `src` must be null or a live pointer to an instance of the type
    /// this codec describes, and must stay valid for the duration of the call. For
    /// `ReadSource::Slot` the pointer must additionally point at an initialized machine word.
    /// `env` must be the environment of the thread currently running the JavaScript main loop.
    unsafe fn read<'e>(&self, env: &'e Env, ctx: ReadCtx<'_>) -> anyhow::Result<Unknown<'e>> {
        match ctx.source {
            ReadSource::Call(stash) => self.decode_call(env, stash),
            ReadSource::Value(ptr, context) if ctx.lent => unsafe {
                self.read_lent_value(env, ptr, context, ctx.transfer)
            },
            ReadSource::Value(ptr, context) => unsafe {
                self.read_value(env, ptr, context, ctx.transfer)
            },
            ReadSource::Slot(ptr, context) => unsafe {
                self.read_pointer_slot(env, ptr, context, ctx.transfer, ctx.lent)
            },
        }
    }

    fn decode_call<'e>(&self, env: &'e Env, _stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        let _ = env;
        bail!("This type cannot be decoded from Stash")
    }

    /// Whether the value this codec describes is stored inside its owner rather than behind a
    /// pointer, which is how a struct field that embeds another struct is laid out.
    fn is_inline(&self) -> bool {
        false
    }

    /// # Safety
    ///
    /// `_ptr` must be null or a live pointer to an instance of the type this codec describes,
    /// valid for reads for the duration of the call. Ownership is not taken unless the concrete
    /// codec documents otherwise. `env` must belong to the thread running the JavaScript main
    /// loop.
    unsafe fn read_value<'e>(
        &self,
        env: &'e Env,
        _ptr: *mut c_void,
        _context: &str,
        _transfer: Ownership,
    ) -> anyhow::Result<Unknown<'e>> {
        let _ = env;
        bail!("This type cannot be read from pointer")
    }

    /// Reads an instance the caller lends for the length of a single call. The default copies it
    /// the way any other read would; a codec that can lend the caller's own instance to JavaScript
    /// overrides this, so that a callback writing through the value reaches what the caller reads
    /// back once the callback returns.
    ///
    /// # Safety
    ///
    /// Same as [`Decoder::read_value`], and `ptr` must additionally stay valid for no longer than
    /// the call that lends it, which is what the surrounding [`crate::handle::BorrowScope`] ends.
    unsafe fn read_lent_value<'e>(
        &self,
        env: &'e Env,
        ptr: *mut c_void,
        context: &str,
        transfer: Ownership,
    ) -> anyhow::Result<Unknown<'e>> {
        unsafe { self.read_value(env, ptr, context, transfer) }
    }

    fn decode<'e>(&self, env: &'e Env, stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        unsafe { self.read(env, ReadCtx::call(stash)) }
    }

    fn decode_with_context<'e>(
        &self,
        env: &'e Env,
        stash: &ffi::Stash,
        _ffi_args: &[ffi::Stash],
        _arg_codecs: &[Codec],
    ) -> anyhow::Result<Unknown<'e>> {
        self.decode(env, stash)
    }

    /// # Safety
    ///
    /// `ptr` must point at an initialized, readable machine word holding a pointer to an instance
    /// of the type this codec describes (a C out-parameter slot). The word itself need not be
    /// aligned; it is read unaligned. `env` must belong to the thread running the JavaScript main
    /// loop.
    unsafe fn read_pointer_slot<'e>(
        &self,
        env: &'e Env,
        ptr: *const c_void,
        context: &str,
        transfer: Ownership,
        lent: bool,
    ) -> anyhow::Result<Unknown<'e>> {
        if self.is_inline() {
            bail!(
                "{context}: a value stored inline has no pointer slot to read, it can only be decoded as a field of the instance that holds it"
            );
        }

        let inner_ptr = unsafe { ptr.cast::<*mut c_void>().read_unaligned() };
        let ctx = ReadCtx::value(inner_ptr, context).with_transfer(transfer);

        unsafe { self.read(env, if lent { ctx.lent() } else { ctx }) }
    }

    fn decode_non_null<'e, F>(
        &self,
        env: &'e Env,
        ptr: *mut c_void,
        decode: F,
    ) -> anyhow::Result<Unknown<'e>>
    where
        F: FnOnce(*mut c_void) -> anyhow::Result<Unknown<'e>>,
    {
        if ptr.is_null() {
            return Ok(value::js_null(env)?);
        }
        decode(ptr)
    }

    fn decode_call_non_null<'e, F>(
        &self,
        env: &'e Env,
        stash: &ffi::Stash,
        label: &str,
        decode: F,
    ) -> anyhow::Result<Unknown<'e>>
    where
        F: FnOnce(*mut c_void) -> anyhow::Result<Unknown<'e>>,
    {
        match stash.as_non_null_ptr(label)? {
            Some(ptr) => decode(ptr),
            None => Ok(value::js_null(env)?),
        }
    }
}

#[enum_dispatch]
pub trait PtrWriter {
    fn write_return_to_ptr(
        &self,
        env: &Env,
        ret: ffi::Slot,
        value: &Result<Unknown<'_>, ()>,
    ) -> anyhow::Result<()> {
        let _ = (env, value);
        unsafe { ret.store(std::ptr::null_mut()) };
        Ok(())
    }

    fn write_value_to_ptr(
        &self,
        env: &Env,
        slot: ffi::Slot,
        value: Unknown<'_>,
        init: SlotInit,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        let _ = (env, slot, value, init);
        bail!("This type cannot be written to a raw pointer")
    }
}

#[enum_dispatch(Encoder, Decoder, PtrWriter)]
#[derive(Debug, Clone)]
pub enum Codec {
    Integer(IntegerCodec),
    BigInt(BigIntCodec),
    Float(FloatCodec),
    Bytes(BytesCodec),
    Void(VoidCodec),
    Object(ObjectCodec),
    Boxed(BoxedCodec),
    MatchInfo(MatchInfoCodec),
    Struct(StructCodec),
    Fundamental(FundamentalCodec),
    Array(ArrayCodec),
    Buffer(BufferCodec),
    HashTable(HashTableCodec),
    Callback(CallbackCodec),
    Ref(RefCodec),
}

impl Codec {
    pub(crate) fn validate_outbound_hash_tables(&self) -> anyhow::Result<()> {
        match self {
            Self::HashTable(table) => table.validate_outbound_hash_tables(),
            Self::Array(array) => array.item_codec.validate_outbound_hash_tables(),
            Self::Ref(reference) => reference.inner_codec().validate_outbound_hash_tables(),
            Self::Callback(callback) => {
                validate_callback_outputs(&callback.arg_codecs, &callback.return_codec)
            }
            _ => Ok(()),
        }
    }

    pub(crate) fn field_size(&self) -> Option<usize> {
        match self {
            Self::Struct(codec) if codec.inline => codec.size,
            Self::Boxed(codec) if codec.inline => codec.size,
            Self::Fundamental(codec) if codec.inline => None,
            Self::Void(_) => Some(0),
            _ => Some(unsafe { (*self.libffi_type().as_raw_ptr()).size }),
        }
    }

    /// Whether this codec encodes an instance or a record, whose class or type a handle must match.
    pub(crate) fn holds_handles(&self) -> bool {
        matches!(
            self,
            Self::Object(_) | Self::Boxed(_) | Self::Struct(_) | Self::Fundamental(_)
        )
    }

    /// This codec, taking a copy of or a reference to every instance or record it encodes, which
    /// is how a container that owns its elements receives them.
    pub(crate) fn transferred(&self) -> Cow<'_, Self> {
        if !self.holds_handles() || self.transfer().is_full() {
            return Cow::Borrowed(self);
        }
        let mut codec = self.clone();
        if let Self::Object(ObjectCodec { ownership, .. })
        | Self::Boxed(BoxedCodec { ownership, .. })
        | Self::Struct(StructCodec { ownership, .. })
        | Self::Fundamental(FundamentalCodec { ownership, .. }) = &mut codec
        {
            *ownership = Ownership::Full;
        }
        Cow::Owned(codec)
    }

    /// This codec as the element of a container lent to C, which owns a copy of or a reference to
    /// each instance or record it holds, as [`Self::transferred`] gives them, except a record this
    /// side cannot copy, which it can only lend.
    pub(crate) fn lent_element(&self) -> Cow<'_, Self> {
        match self {
            Self::Struct(record) if !record.is_duplicable() => Cow::Borrowed(self),
            _ => self.transferred(),
        }
    }

    /// Whether this codec and `other` encode handles of one type, so that a table keyed and
    /// valued by them can hold one pointer as both the key and the value of an entry, as a set
    /// does.
    pub(crate) fn is_same_handle_type(&self, other: &Self) -> anyhow::Result<bool> {
        Ok(match (self, other) {
            (Self::Object(key), Self::Object(value)) => {
                key.expected_type()? == value.expected_type()?
            }
            (Self::Fundamental(key), Self::Fundamental(value)) => {
                key.unref_label == value.unref_label
            }
            (Self::Boxed(key), Self::Boxed(value)) => key.type_name == value.type_name,
            (Self::Struct(key), Self::Struct(value)) => key.type_name == value.type_name,
            _ => false,
        })
    }

    /// The function a container calls to release an element it received from this codec: the
    /// one that releases the copy or reference [`Encoder::ref_for_transfer`] transfers, or none
    /// for an element transferred as it is.
    pub(crate) fn transfer_destroy(&self) -> anyhow::Result<glib::ffi::GDestroyNotify> {
        match self {
            Self::Object(object) if object.ownership.is_full() => {
                Ok(Some(object::g_object_unref_wrapper))
            }
            Self::Fundamental(fundamental) if fundamental.ownership.is_full() => {
                let (ref_fn, unref_fn) = fundamental.lookup_fns()?;
                if ref_fn.is_none() {
                    return Ok(None);
                }
                unref_fn.map(Some).ok_or_else(|| {
                    anyhow::anyhow!(
                        "A fundamental element takes a reference but declares no unref function to release it"
                    )
                })
            }
            Self::Struct(record) if record.ownership.is_full() => record.copy_free_fn().map(Some),
            Self::Boxed(boxed) if boxed.ownership.is_full() => boxed.copy_free_fn().map(Some),
            _ => Ok(None),
        }
    }

    /// The type a handle this codec decodes declares: a record's, by its `GType` or its name.
    pub(crate) fn declared_type(&self) -> anyhow::Result<Option<DeclaredType>> {
        match self {
            Self::Struct(codec) => Ok(codec.declared_type()),
            Self::Boxed(codec) => codec.declared_type(),
            _ => Ok(None),
        }
    }

    /// Whether the record this codec describes holds plain values only, with no pointer and no
    /// `GType`, as its descriptor declares.
    pub(crate) fn is_value_safe(&self) -> bool {
        match self {
            Self::Struct(codec) => codec.value_safe,
            Self::Boxed(codec) => codec.value_safe,
            Self::Fundamental(codec) => codec.value_safe,
            _ => false,
        }
    }

    /// Whether the record this codec decodes holds pointers and counts no references of its own,
    /// so it can point into an instance it does not keep alive, as an iterator points into its
    /// container.
    pub(crate) fn may_borrow_pointers(&self) -> bool {
        match self {
            Self::Struct(codec) => !codec.value_safe,
            Self::Boxed(codec) => !codec.value_safe && codec.lending == Lending::Borrow,
            _ => false,
        }
    }

    /// Whether a call made on an instance lent to a running callback lends the result it returns
    /// without transferring it for as long, instead of taking a reference to it: a mini object
    /// writable only while unique, such as the `GstQuery` a probe reads from its
    /// `GstPadProbeInfo`, so that the callback can answer it.
    pub(crate) fn is_lent_with_receiver(&self) -> bool {
        matches!(
            self,
            Self::Boxed(codec) if codec.ownership.is_borrowed()
                && matches!(codec.lending, Lending::BorrowUnique | Lending::BorrowUniqueReadonly)
        )
    }

    /// Whether the argument this codec encodes is storage the callee fills, such as a struct the
    /// caller allocates for an out parameter.
    pub(crate) fn is_caller_allocated(&self) -> bool {
        match self {
            Self::Struct(codec) => codec.caller_allocated,
            Self::Boxed(codec) => codec.caller_allocated,
            _ => false,
        }
    }

    /// The size of the record that the callee fills through this argument, unless the size is unknown
    /// or the record is a `GValue`, which its caller initializes.
    pub(crate) fn filled_size(&self) -> Option<usize> {
        match self {
            Self::Struct(codec) if codec.caller_allocated => codec.size,
            Self::Boxed(codec) if codec.caller_allocated && codec.type_name != "GValue" => {
                codec.size
            }
            _ => None,
        }
    }

    /// Whether a record a call writes through this argument, into storage the caller allocated or
    /// through an out pointer, can point into an instance it does not keep alive.
    pub(crate) fn writes_borrowing_record(&self) -> bool {
        match self {
            Self::Ref(reference) => reference.inner_codec().may_borrow_pointers(),
            _ => self.is_caller_allocated() && self.may_borrow_pointers(),
        }
    }

    #[must_use]
    pub fn transfer(&self) -> Ownership {
        match self {
            Self::Object(codec) => codec.ownership,
            Self::Boxed(codec) => codec.ownership,
            Self::MatchInfo(codec) => codec.ownership,
            Self::Struct(codec) => codec.ownership,
            Self::Bytes(codec) => codec.ownership,
            Self::Array(codec) => codec.ownership,
            Self::HashTable(codec) => codec.ownership,
            Self::Fundamental(codec) => codec.ownership,
            Self::Ref(codec) => codec.inner_codec().transfer(),
            Self::Integer(_)
            | Self::BigInt(_)
            | Self::Float(_)
            | Self::Void(_)
            | Self::Buffer(_)
            | Self::Callback(_) => Ownership::Borrowed,
        }
    }

    #[must_use]
    pub fn is_handle_backed(&self) -> bool {
        matches!(
            self,
            Codec::Object(_)
                | Codec::Boxed(_)
                | Codec::MatchInfo(_)
                | Codec::Struct(_)
                | Codec::Fundamental(_)
        )
    }

    #[must_use]
    pub fn is_scalar(&self) -> bool {
        matches!(self, Codec::Integer(_) | Codec::BigInt(_) | Codec::Float(_))
    }

    /// The value JavaScript is given for a result or output that is not set: zero for a number, and
    /// null for any other type.
    pub(crate) fn unset_value<'e>(&self, env: &'e Env) -> anyhow::Result<Unknown<'e>> {
        match self {
            Self::BigInt(_) => bigint::bigint_to_unknown(env, 0),
            Self::Integer(_) | Self::Float(_) => Ok(0.0_f64.into_unknown(env)?),
            _ => Ok(value::js_null(env)?),
        }
    }

    /// Whether an argument encoded by this codec can give the callee a view's memory.
    fn can_lend_view(&self) -> bool {
        match self {
            Self::Buffer(_) | Self::Array(_) => true,
            Self::Ref(reference) => matches!(reference.inner_codec(), Self::Array(_)),
            _ => false,
        }
    }

    /// Whether a callee passed this value can run JavaScript: a callback, an object whose signal
    /// handlers, vfunc overrides or finalizer can be JavaScript, or a record or container that can
    /// hold either.
    fn reaches_javascript(&self) -> bool {
        match self {
            Self::Callback(_)
            | Self::Object(_)
            | Self::Fundamental(_)
            | Self::Boxed(_)
            | Self::Struct(_)
            | Self::MatchInfo(_)
            | Self::HashTable(_) => true,
            Self::Array(array) => array.item_codec.reaches_javascript(),
            Self::Ref(reference) => reference.inner_codec().reaches_javascript(),
            Self::Integer(_)
            | Self::BigInt(_)
            | Self::Float(_)
            | Self::Bytes(_)
            | Self::Void(_)
            | Self::Buffer(_) => false,
        }
    }
}

impl std::fmt::Display for Codec {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Integer(kind) => f.write_str(kind.name()),
            Self::BigInt(kind) => f.write_str(kind.name()),
            Self::Float(kind) => f.write_str(kind.name()),
            Self::Bytes(_) => f.write_str("string"),
            Self::Void(_) => f.write_str("void"),
            Self::Object(_) => f.write_str("object"),
            Self::Boxed(t) => f.write_str(&t.type_name),
            Self::MatchInfo(_) => f.write_str("GMatchInfo"),
            Self::Struct(_) => f.write_str("record"),
            Self::Fundamental(_) => f.write_str("fundamental instance"),
            Self::Array(_) => f.write_str("array"),
            Self::Buffer(_) => f.write_str("pointer"),
            Self::HashTable(_) => f.write_str("hash table"),
            Self::Callback(_) => f.write_str("callback"),
            Self::Ref(t) => write!(f, "reference to a {}", t.inner_codec()),
        }
    }
}
