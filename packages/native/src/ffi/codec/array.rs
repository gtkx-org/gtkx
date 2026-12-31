use std::ffi::{CStr, c_char};

use anyhow::bail;
pub use container::{ArrayBounds, ArrayKind, ElementOwnership};
use container::{ArrayContainer, ArrayContainerCodec, ArrayRead, ViewEncoding};
pub(crate) use count::{ArrayCount, CountedArray};
use item::ItemCodec;
use null_terminated::terminated_ptrs;
use strings::ByteStrings;

use super::prelude::*;
use crate::ffi::codec::{ArgumentRangeError, Codec, FloatCodec};
use crate::value::TypedView;

mod byte_array;
mod container;
mod count;
mod cursor;
mod fixed;
mod garray;
mod item;
mod list;
mod null_terminated;
mod ptr_array;
mod sized;
mod strings;

/// The fewest numbers or strings an array needs for passing them to the runtime in one buffer to
/// cost less than giving it each of them.
const PACKED_ARRAY_MIN_LEN: usize = 8;

#[derive(Debug, Clone)]
pub struct ArrayCodec {
    pub item_codec: Box<Codec>,
    pub ownership: Ownership,
    pub(crate) element_ownership: ElementOwnership,
    pub element_size: Option<usize>,
    pub(crate) is_bytes: bool,
    pub(crate) caller_allocated: bool,
    pub(crate) zero_terminated: bool,
    pub(crate) container: ArrayContainerCodec,
}

impl ArrayCodec {
    pub fn new(
        item_codec: Box<Codec>,
        kind: ArrayKind,
        ownership: Ownership,
        bounds: ArrayBounds,
        element_size: Option<usize>,
        is_bytes: bool,
        element_ownership: ElementOwnership,
    ) -> anyhow::Result<Self> {
        anyhow::ensure!(
            kind != ArrayKind::Cursor || ownership.is_borrowed(),
            "A cursor array borrows another argument's buffer and cannot transfer ownership"
        );
        anyhow::ensure!(
            !is_bytes || ItemCodec::from_codec(&item_codec).is_some_and(ItemCodec::is_byte),
            "A byte array descriptor needs a uint8 item codec, got {item_codec}"
        );

        if element_ownership == ElementOwnership::Container {
            anyhow::ensure!(
                matches!(kind, ArrayKind::GPtrArray | ArrayKind::GArray),
                "Container element ownership requires GPtrArray or GArray"
            );
            anyhow::ensure!(
                matches!(
                    &*item_codec,
                    Codec::Integer(_) | Codec::BigInt(_) | Codec::Float(_)
                ) || item_codec.transfer().is_full(),
                "Container-owned resources require full item ownership"
            );
        }

        Ok(Self {
            item_codec,
            ownership,
            element_ownership,
            element_size,
            is_bytes,
            caller_allocated: false,
            zero_terminated: false,
            container: ArrayContainerCodec::from_kind(kind, bounds)?,
        })
    }

    /// Marks a length-bounded array whose GIR also declares `zero-terminated=1`. The callee takes
    /// its count from the length argument but may still walk to the terminating zero element, so
    /// the encoded buffer has one zero element past the declared length.
    #[must_use]
    pub fn zero_terminated(mut self) -> Self {
        self.zero_terminated = true;
        self
    }

    /// Marks the array as a caller-allocated out parameter: the runtime allocates the buffer the
    /// callee fills in, using a bounded buffer or an initially empty `GArray` or `GByteArray`.
    pub fn caller_allocated(mut self) -> anyhow::Result<Self> {
        anyhow::ensure!(
            self.container.fixed_extent().is_some()
                || matches!(self.container, ArrayContainerCodec::Sized(_))
                || self.is_growable_container(),
            "A caller-allocated array descriptor needs a fixed size, a capacity, or a GArray or GByteArray container"
        );
        self.element_stride()?;
        self.caller_allocated = true;
        Ok(self)
    }

    pub(crate) fn caller_allocation_len(
        &self,
        capacity: Option<usize>,
    ) -> anyhow::Result<Option<usize>> {
        if !self.caller_allocated || self.is_growable_container() {
            return Ok(None);
        }
        let Some(extent) = self.container.fixed_extent().or(capacity) else {
            bail!("A caller-allocated array requires a capacity");
        };
        let byte_len = extent
            .checked_add(usize::from(self.zero_terminated))
            .and_then(|slots| self.element_stride().ok()?.checked_mul(slots))
            .ok_or_else(|| anyhow::anyhow!("Caller-allocated array size overflow"))?;
        Ok(Some(byte_len))
    }

    pub(crate) fn is_length_bounded(&self) -> bool {
        self.container.is_length_bounded()
    }

    pub(crate) fn is_input_only(&self) -> bool {
        matches!(self.container, ArrayContainerCodec::Input(_))
    }

    pub(crate) fn has_inline_record_items(&self) -> bool {
        self.inline_element_size().is_some()
    }

    pub(crate) fn is_flat_inline_container(&self) -> bool {
        matches!(
            self.container,
            ArrayContainerCodec::NullTerminated(_)
                | ArrayContainerCodec::Input(_)
                | ArrayContainerCodec::Sized(_)
                | ArrayContainerCodec::Fixed(_)
                | ArrayContainerCodec::Cursor(_)
        )
    }

    pub(crate) fn is_garray_container(&self) -> bool {
        matches!(self.container, ArrayContainerCodec::GArray(_))
    }

    /// Whether the array is a `GArray` or `GByteArray`, a container a caller can allocate empty
    /// for the callee to grow in place.
    pub(crate) fn is_growable_container(&self) -> bool {
        matches!(
            self.container,
            ArrayContainerCodec::GArray(_) | ArrayContainerCodec::ByteArray(_)
        )
    }

    /// Allocates the empty container a caller-allocated output passes the callee to grow.
    pub(crate) fn encode_empty(&self, env: Env) -> anyhow::Result<ffi::Stash> {
        self.container.encode_empty(self, env)
    }

    pub(crate) fn decode_borrowed_with_context<'e>(
        &self,
        env: &'e Env,
        stash: &ffi::Stash,
        ffi_args: &[ffi::Stash],
        arg_codecs: &[Codec],
    ) -> anyhow::Result<Unknown<'e>> {
        self.container.decode_with_context(
            self,
            env,
            stash,
            ffi_args,
            arg_codecs,
            ArrayRead::Borrowed,
        )
    }

    pub(crate) fn ptr_array_item(&self) -> Option<Box<Codec>> {
        (matches!(self.container, ArrayContainerCodec::PtrArray(_))
            && self.element_ownership == ElementOwnership::Separate)
            .then(|| self.item_codec.clone())
    }

    fn declared_read(&self, ownership: Ownership) -> ArrayRead {
        match self.element_ownership {
            ElementOwnership::Separate => ArrayRead::Declared(ownership),
            ElementOwnership::Container => ArrayRead::Container(ownership),
        }
    }

    pub(crate) fn replacement_extent(
        &self,
        ffi_args: &[ffi::Stash],
        arg_codecs: &[Codec],
    ) -> anyhow::Result<Option<usize>> {
        match &self.container {
            ArrayContainerCodec::Sized(sized) => sized.extent(ffi_args, arg_codecs).map(Some),
            _ => Ok(self.container.fixed_extent()),
        }
    }

    /// Writes `value` into `slot`, releasing the array the slot held, which had `old_extent`
    /// elements. Returns with the transfer to keep the number of elements written.
    pub(crate) fn write_value_with_extent(
        &self,
        env: Env,
        slot: ffi::Slot,
        value: Unknown<'_>,
        init: SlotInit,
        old_extent: Option<usize>,
    ) -> anyhow::Result<(Option<ffi::PendingTransfer>, usize)> {
        let mut written = 0;
        let transfer = write_container_value(
            slot,
            value,
            init,
            self.ownership,
            "array pointer write",
            |value| {
                let (stash, extent) = self.encode_with_count(env, value, ViewEncoding::Lent)?;
                written = extent;
                Ok(stash)
            },
            || self.container_release(old_extent),
        )?;
        Ok((transfer, written))
    }

    /// Writes a callback's returned array into `ret`, which takes ownership of it, and returns the
    /// number of elements written, or the error that kept the array from being encoded. The types
    /// of such a result exclude a typed array, which is refused.
    pub(crate) fn write_counted_return(
        &self,
        env: Env,
        ret: ffi::Slot,
        value: &std::result::Result<Unknown<'_>, ()>,
    ) -> anyhow::Result<Option<usize>> {
        let mut written = None;
        let container = encode_and_leak_container(value, "array vfunc return", |value| {
            let (stash, extent) = self.encode_with_count(env, value, ViewEncoding::Lent)?;
            written = Some(extent);
            Ok(stash)
        })?;
        unsafe { ret.store(container) };
        Ok(if container.is_null() {
            Some(0)
        } else {
            written
        })
    }

    fn container_release(
        &self,
        old_extent: Option<usize>,
    ) -> anyhow::Result<impl FnOnce(*mut c_void) + '_> {
        let release = self.owned_release_plan()?;
        anyhow::ensure!(
            old_extent.is_some()
                || release.elements.is_none()
                || !matches!(
                    self.container,
                    ArrayContainerCodec::Sized(_) | ArrayContainerCodec::Fixed(_)
                ),
            "Replacing an owned sized-array field needs its original length"
        );
        Ok(move |ptr| self.release_owned(ptr, release, old_extent))
    }

    /// How to release an array this codec describes once its holder owns it: the container, and
    /// each element too when the array owns its elements. It resolves the element type's release
    /// on this thread, so that [`Self::release_owned`] can run on any thread.
    pub(crate) fn owned_release_plan(&self) -> anyhow::Result<ArrayRelease> {
        let container = match (&*self.item_codec, self.container.release_kind()) {
            (Codec::Bytes(item), ffi::ReleaseKind::GFree)
                if item.ownership.is_full()
                    && matches!(self.container, ArrayContainerCodec::NullTerminated(_)) =>
            {
                ffi::ReleaseKind::StrFreeV
            }
            (_, release) => release,
        };
        let separate = self.inline_element_size().is_none();
        let walks_elements = match &self.container {
            ArrayContainerCodec::List(_) => true,
            ArrayContainerCodec::NullTerminated(_) => {
                separate && self.item_codec.is_handle_backed()
            }
            ArrayContainerCodec::Sized(_) | ArrayContainerCodec::Fixed(_) => separate,
            ArrayContainerCodec::PtrArray(_) | ArrayContainerCodec::GArray(_) => {
                separate && self.element_ownership == ElementOwnership::Separate
            }
            ArrayContainerCodec::Input(_)
            | ArrayContainerCodec::Cursor(_)
            | ArrayContainerCodec::ByteArray(_) => false,
        };
        Ok(ArrayRelease {
            container,
            elements: if walks_elements {
                self.item_codec.owned_release()?
            } else {
                None
            },
        })
    }

    /// Releases `ptr`, an array this codec describes that its holder owns, as `release` says.
    /// `extent` is its element count, which a length-bounded array that owns its elements needs.
    pub(crate) fn release_owned(
        &self,
        ptr: *mut c_void,
        release: ArrayRelease,
        extent: Option<usize>,
    ) {
        let container = ffi::PendingTransfer::new(ptr, release.container);
        let Some(item) = release.elements else {
            return;
        };
        let release_element = |element| drop(ffi::PendingTransfer::new(element, item));
        match &self.container {
            ArrayContainerCodec::Sized(_) | ArrayContainerCodec::Fixed(_) => {
                if let Some(length) = extent {
                    (0..length)
                        // SAFETY: a length-bounded array of separately owned elements holds
                        // `length` pointers, one per element.
                        .map(|index| unsafe {
                            ptr.cast::<*mut c_void>().add(index).read_unaligned()
                        })
                        .for_each(release_element);
                }
            }
            ArrayContainerCodec::NullTerminated(_) => {
                terminated_ptrs(ptr).for_each(release_element);
            }
            ArrayContainerCodec::List(list) => list.release_items(ptr, item),
            ArrayContainerCodec::PtrArray(_) => {
                ptr_array::GPtrArrayCodec::items(ptr).for_each(release_element);
            }
            ArrayContainerCodec::GArray(_) => {
                garray::GArrayCodec::items(ptr).for_each(release_element);
            }
            ArrayContainerCodec::Input(_)
            | ArrayContainerCodec::Cursor(_)
            | ArrayContainerCodec::ByteArray(_) => {}
        }
        drop(container);
    }
}

/// What releasing an owned array frees, as [`ArrayCodec::owned_release_plan`] resolves it.
#[derive(Debug, Clone, Copy)]
pub(crate) struct ArrayRelease {
    container: ffi::ReleaseKind,
    elements: Option<ffi::ReleaseKind>,
}

pub(super) fn build_js_array<'e>(
    env: &'e Env,
    items: Vec<Unknown<'e>>,
) -> anyhow::Result<Unknown<'e>> {
    Ok(value::js_array(env, items)?)
}

pub(super) fn read_bytes_item(value: Unknown<'_>) -> anyhow::Result<Vec<u8>> {
    super::bytes::read_bytes(value)?.ok_or_else(|| anyhow::anyhow!("Expected Uint8Array"))
}

/// The elements of an array argument as read from JavaScript.
enum ArrayItems<'a, 'v> {
    Values(&'a [Unknown<'v>]),
    /// Strings the runtime packed into one `Uint8Array`.
    Strings(ByteStrings),
}

impl ArrayItems<'_, '_> {
    fn len(&self) -> usize {
        match self {
            Self::Values(values) => values.len(),
            Self::Strings(strings) => strings.len(),
        }
    }
}

impl ArrayCodec {
    /// Checks that each element of `value`, a JavaScript array of instances or records, passes
    /// for the element type, before anything is encoded.
    pub(crate) fn check_handle_items(&self, value: Unknown<'_>) -> anyhow::Result<()> {
        if !self.item_codec.holds_handles() || !value.is_array()? {
            return Ok(());
        }
        let array: Array<'_> = value::read_napi(value)?;
        for i in 0..array.len() {
            let item: Unknown<'_> = array
                .get(i)?
                .ok_or_else(|| anyhow::anyhow!("array element {i} is missing"))?;
            self.item_codec
                .checked_handle_ptr(item, "array element", |_| Ok(()))?;
        }
        Ok(())
    }

    /// Encodes `value` for a call that may lend it a view's own memory, and returns with it the
    /// number of elements the encoding holds: the elements read from a JavaScript array, the
    /// strings a string array packs into one `Uint8Array`, the elements of another typed array as
    /// its own memory holds them, or none for `null`. A callee that frees the array gets a copy of
    /// the view's memory.
    pub(crate) fn encode_counted(
        &self,
        env: Env,
        value: Unknown<'_>,
    ) -> anyhow::Result<(ffi::Stash, usize)> {
        let encoding = if self.ownership.is_borrowed() {
            ViewEncoding::Lent
        } else {
            ViewEncoding::Copy
        };
        self.encode_with_count(env, value, encoding)
    }

    /// Encodes `value` as [`Self::encode_counted`] does, copying a view's memory instead of
    /// lending it.
    pub(crate) fn encode_owned_counted(
        &self,
        env: Env,
        value: Unknown<'_>,
    ) -> anyhow::Result<(ffi::Stash, usize)> {
        self.encode_with_count(env, value, ViewEncoding::Copy)
    }

    fn encode_with_count(
        &self,
        env: Env,
        value: Unknown<'_>,
        encoding: ViewEncoding,
    ) -> anyhow::Result<(ffi::Stash, usize)> {
        if value.is_array()? {
            let array: Array<'_> = value::read_napi(value)?;
            let len = array.len();
            let mut items = Vec::with_capacity(len as usize);
            for i in 0..len {
                let item: Unknown<'_> = array
                    .get(i)?
                    .ok_or_else(|| anyhow::anyhow!("array element {i} is missing"))?;
                items.push(item);
            }
            let stash = self
                .container
                .encode(self, env, ArrayItems::Values(&items))?;
            return Ok((stash, items.len()));
        }
        if let Some(view) = TypedView::from_unknown(&env, value)? {
            if matches!(*self.item_codec, Codec::Bytes(_)) {
                let strings = ByteStrings::unpack(&view)?;
                let count = strings.len();
                let stash = self
                    .container
                    .encode(self, env, ArrayItems::Strings(strings))?;
                return Ok((stash, count));
            }
            let stash = self.container.encode_buffer_view(self, &view, encoding)?;
            return Ok((stash, view.length()));
        }
        match value.get_type()? {
            ValueType::Null | ValueType::Undefined => {
                Ok((ffi::Stash::Ptr(std::ptr::null_mut()), 0))
            }
            _ => bail_expected!("an Array", "array"),
        }
    }
}

impl Encoder for ArrayCodec {
    fn encode(&self, env: &Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        self.encode_counted(*env, value).map(|(stash, _)| stash)
    }

    fn encode_owned(&self, env: &Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        self.encode_owned_counted(*env, value)
            .map(|(stash, _)| stash)
    }
}

impl Decoder for ArrayCodec {
    fn decode_call<'e>(&self, env: &'e Env, stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        self.container
            .decode(self, env, stash, self.declared_read(self.ownership))
    }

    unsafe fn read_value<'e>(
        &self,
        env: &'e Env,
        ptr: *mut c_void,
        _context: &str,
        transfer: Ownership,
    ) -> anyhow::Result<Unknown<'e>> {
        if ptr.is_null() {
            return Ok(value::js_null(env)?);
        }
        let read = if transfer.is_borrowed() {
            ArrayRead::Borrowed
        } else {
            self.declared_read(transfer)
        };
        self.container
            .decode(self, env, &ffi::Stash::Ptr(ptr), read)
    }

    fn decode_with_context<'e>(
        &self,
        env: &'e Env,
        stash: &ffi::Stash,
        ffi_args: &[ffi::Stash],
        arg_codecs: &[Codec],
    ) -> anyhow::Result<Unknown<'e>> {
        self.container.decode_with_context(
            self,
            env,
            stash,
            ffi_args,
            arg_codecs,
            self.declared_read(self.ownership),
        )
    }
}

impl PtrWriter for ArrayCodec {
    fn write_value_to_ptr(
        &self,
        env: &Env,
        slot: ffi::Slot,
        value: Unknown<'_>,
        init: SlotInit,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        self.write_value_with_extent(*env, slot, value, init, self.container.fixed_extent())
            .map(|(transfer, _)| transfer)
    }
}

trait ArrayKindEncoder {
    fn encode_byte_strings(
        &self,
        strings: ByteStrings,
        dup_items: bool,
        ownership: Ownership,
    ) -> anyhow::Result<ffi::Stash>;

    fn encode_handles(
        &self,
        handles: Vec<crate::handle::Handle>,
        item_codec: &Codec,
        ownership: Ownership,
    ) -> anyhow::Result<ffi::Stash>;

    /// Whether this container holds one pointer per slot, so that a whole-number element is
    /// packed into the slot itself rather than into a contiguous buffer of its own width.
    fn holds_pointer_slots(&self) -> bool {
        false
    }

    /// Packs the elements into the container's own pointer-sized slots, and is only called
    /// when `holds_pointer_slots` reports that the container has them.
    fn encode_pointer_words(
        &self,
        _words: Vec<*mut c_void>,
        _ownership: Ownership,
    ) -> anyhow::Result<ffi::Stash> {
        unreachable!("a container without pointer slots is never asked to fill them")
    }
}

/// Packs a whole number into a pointer-sized slot the way `GINT_TO_POINTER` does, keeping the
/// sign so that a negative element survives the round trip through a `GList` node.
#[allow(clippy::cast_possible_truncation)]
fn pointer_word(value: f64) -> *mut c_void {
    value as isize as *mut c_void
}

fn transfer_items(
    handles: &[crate::handle::Handle],
    item_codec: &Codec,
    context: &str,
) -> anyhow::Result<(Vec<*mut c_void>, Vec<ffi::PendingTransfer>)> {
    let mut ptrs = Vec::with_capacity(handles.len() + 1);
    let mut acquired: Vec<ffi::PendingTransfer> = Vec::new();
    for handle in handles {
        handle.retain_lease()?;
        let ptr = handle.as_ptr();
        if ptr.is_null() {
            bail!("GObject in {context} has a null pointer");
        }
        let release = item_codec.transfer_release()?;
        let element = unsafe { item_codec.ref_for_transfer(ptr) }?;
        if let Some(release) = release {
            acquired.push(ffi::PendingTransfer::new(element, release));
        }
        ptrs.push(element);
    }
    Ok((ptrs, acquired))
}

impl ArrayCodec {
    fn extract_numbers(array: &[Unknown<'_>]) -> anyhow::Result<Vec<f64>> {
        array
            .iter()
            .map(|&v| match v.get_type()? {
                ValueType::Number => Ok(value::read_napi::<f64>(v)?),
                other => bail!("Expected a Number, got {}", value::type_description(other)),
            })
            .collect()
    }

    /// Whether the callee takes each string of a string array, so that it needs a copy to free.
    fn dups_strings(&self) -> bool {
        matches!(&*self.item_codec, Codec::Bytes(item) if item.ownership.is_full())
    }

    fn extract_handles(&self, array: &[Unknown<'_>]) -> anyhow::Result<Vec<crate::handle::Handle>> {
        array
            .iter()
            .map(|&v| {
                let ptr = self
                    .item_codec
                    .checked_handle_ptr(v, "array element", |handle| {
                        self.item_codec.check_argument(handle)
                    })?;
                Ok(crate::handle::Handle::from_glib_borrow(ptr))
            })
            .collect()
    }

    fn item_element_size(&self) -> Option<usize> {
        ItemCodec::from_codec(&self.item_codec).map(ItemCodec::element_size)
    }

    pub(super) fn inline_element_size(&self) -> Option<usize> {
        if !self.item_codec.is_handle_backed() {
            return None;
        }

        self.element_size
    }

    pub(super) fn element_stride(&self) -> anyhow::Result<usize> {
        self.inline_element_size()
            .or_else(|| self.item_element_size())
            .ok_or_else(|| {
                anyhow::anyhow!(
                    "Unsupported item codec for a stride-based array: {}",
                    self.item_codec
                )
            })
    }

    pub(super) fn inline_element_buffer(
        &self,
        stride: usize,
        array: &[Unknown<'_>],
    ) -> anyhow::Result<Vec<u8>> {
        let mut buffer = vec![0u8; array.len() * stride];
        for (index, &element) in array.iter().enumerate() {
            let ptr =
                self.item_codec
                    .checked_handle_ptr(element, "inline array element", |handle| {
                        handle.check_range(0, stride)
                    })?;
            if ptr.is_null() {
                bail!("An inline array element has a null pointer");
            }
            unsafe {
                std::ptr::copy_nonoverlapping(
                    ptr.cast::<u8>().cast_const(),
                    buffer.as_mut_ptr().add(index * stride),
                    stride,
                );
            }
        }

        Ok(buffer)
    }

    fn decode_inline<'e>(
        &self,
        env: &'e Env,
        stride: usize,
        data: *const u8,
        len: usize,
        read: ArrayRead,
    ) -> anyhow::Result<Vec<Unknown<'e>>> {
        value::checked_array_length(len)?;

        (0..len)
            .map(|index| {
                let ptr = unsafe { data.add(index * stride).cast_mut().cast() };
                if self.is_flat_inline_container()
                    && read.transfer().is_full()
                    && self.item_codec.transfer().is_full()
                {
                    let owned = unsafe { glib::ffi::g_memdup2(ptr, stride) };
                    return self.item_codec.decode(env, &ffi::Stash::Ptr(owned));
                }
                if read.borrows_items() {
                    self.decode_borrowed_item(env, ptr)
                } else {
                    unsafe {
                        self.item_codec
                            .read(env, ReadCtx::value(ptr, "array element"))
                    }
                }
            })
            .collect()
    }

    fn decode_bytes_or_items<'e>(
        &self,
        env: &'e Env,
        data: *const u8,
        len: usize,
        context: &str,
        read: ArrayRead,
    ) -> anyhow::Result<Unknown<'e>> {
        if self.is_bytes {
            return Ok(unsafe { value::js_byte_array(env, data, len) }?);
        }

        self.decode_contiguous(env, self.item_codec(context)?, data, len, read)
    }

    fn item_codec(&self, context: &str) -> anyhow::Result<ItemCodec> {
        ItemCodec::from_codec(&self.item_codec)
            .ok_or_else(|| anyhow::anyhow!("Unsupported {context} item codec: {}", self.item_codec))
    }

    fn encode_items(
        &self,
        env: Env,
        encoder: &dyn ArrayKindEncoder,
        items: ArrayItems<'_, '_>,
    ) -> anyhow::Result<ffi::Stash> {
        self.encode_items_with_terminator(env, encoder, items, self.zero_terminated)
    }

    fn encode_zero_terminated_items(
        &self,
        env: Env,
        encoder: &dyn ArrayKindEncoder,
        items: ArrayItems<'_, '_>,
    ) -> anyhow::Result<ffi::Stash> {
        self.encode_items_with_terminator(env, encoder, items, true)
    }

    fn extract_terminated_numbers(
        array: &[Unknown<'_>],
        zero_terminated: bool,
    ) -> anyhow::Result<Vec<f64>> {
        let mut numbers = Self::extract_numbers(array)?;
        if zero_terminated {
            numbers.push(0.0);
        }
        Ok(numbers)
    }

    fn finish_scalars<T>(
        &self,
        encoder: &dyn ArrayKindEncoder,
        items: Vec<T>,
        word: impl Fn(&T) -> *mut c_void,
        storage: impl FnOnce(Vec<T>) -> anyhow::Result<ffi::StashStorage>,
    ) -> anyhow::Result<ffi::Stash> {
        if encoder.holds_pointer_slots() {
            let words = items.iter().map(word).collect();

            return encoder.encode_pointer_words(words, self.ownership);
        }

        self.finish_scalar_storage(storage(items)?)
    }

    fn finish_scalar_storage(&self, storage: ffi::StashStorage) -> anyhow::Result<ffi::Stash> {
        if self.ownership.is_borrowed() {
            return Ok(ffi::Stash::Storage(storage));
        }
        let byte_len = storage
            .byte_len()
            .ok_or_else(|| anyhow::anyhow!("Scalar array storage has no measurable byte length"))?;
        let container = unsafe { glib::ffi::g_memdup2(storage.ptr().cast_const(), byte_len) };
        Ok(full_transfer_stash(container, ffi::ReleaseKind::GFree))
    }

    fn encode_items_with_terminator(
        &self,
        env: Env,
        encoder: &dyn ArrayKindEncoder,
        items: ArrayItems<'_, '_>,
        zero_terminated: bool,
    ) -> anyhow::Result<ffi::Stash> {
        let array = match items {
            ArrayItems::Strings(strings) => {
                return encoder.encode_byte_strings(strings, self.dups_strings(), self.ownership);
            }
            ArrayItems::Values(array) => array,
        };
        let terminate_inline = zero_terminated;
        let zero_terminated =
            zero_terminated || (array.is_empty() && self.container.is_length_bounded());
        match self.item_codec("array")? {
            ItemCodec::Integer(kind) => {
                let numbers = Self::extract_terminated_numbers(array, zero_terminated)?;
                for (i, &value) in numbers.iter().enumerate() {
                    kind.checked_to_stash(value)
                        .map_err(|e| anyhow::anyhow!("Array element {i}: {e}"))?;
                }

                self.finish_scalars(
                    encoder,
                    numbers,
                    |&value| pointer_word(value),
                    |numbers| kind.checked_to_stash_storage(&numbers),
                )
            }
            ItemCodec::BigInt(kind) => {
                if encoder.holds_pointer_slots() {
                    return encoder
                        .encode_pointer_words(kind.to_pointer_words(array)?, self.ownership);
                }

                let storage = if zero_terminated {
                    let mut items = array.to_vec();
                    items.push(BigInt::from(0i64).into_unknown(&env)?);
                    kind.to_stash_storage(&items)?
                } else {
                    kind.to_stash_storage(array)?
                };
                self.finish_scalar_storage(storage)
            }
            ItemCodec::Float(kind) => self.finish_scalar_storage(kind.checked_to_stash_storage(
                &Self::extract_terminated_numbers(array, zero_terminated)?,
            )?),
            ItemCodec::Bytes => encoder.encode_byte_strings(
                ByteStrings::from_items(array)?,
                self.dups_strings(),
                self.ownership,
            ),
            ItemCodec::Pointer => {
                if matches!(&*self.item_codec, Codec::Array(_) | Codec::Buffer(_)) {
                    return self.encode_pointer_items(env, encoder, array, zero_terminated);
                }
                if let Some(element_size) = self.inline_element_size() {
                    let mut buffer = self.inline_element_buffer(element_size, array)?;
                    if terminate_inline {
                        buffer.resize(buffer.len() + element_size, 0);
                    }
                    return self.finish_scalar_storage(buffer.into());
                }

                encoder.encode_handles(
                    self.extract_handles(array)?,
                    &self.item_codec,
                    self.ownership,
                )
            }
        }
    }

    fn encode_pointer_items(
        &self,
        env: Env,
        encoder: &dyn ArrayKindEncoder,
        array: &[Unknown<'_>],
        zero_terminated: bool,
    ) -> anyhow::Result<ffi::Stash> {
        anyhow::ensure!(
            self.is_flat_inline_container() || encoder.holds_pointer_slots(),
            "Nested and opaque pointer elements require a pointer array container"
        );
        let mut items = array
            .iter()
            .map(|&item| self.item_codec.encode_owned(&env, item))
            .collect::<anyhow::Result<Vec<_>>>()?;
        let mut pointers = items
            .iter()
            .map(|item| item.as_ptr("nested array item"))
            .collect::<anyhow::Result<Vec<_>>>()?;
        if encoder.holds_pointer_slots() {
            let container = encoder.encode_pointer_words(pointers, self.ownership)?;
            let ptr = container.as_ptr("pointer array container")?;
            items.push(container);
            return Ok(ffi::Stash::Storage(ffi::StashStorage::new(
                ptr,
                ffi::StashData::NestedArray(items, Vec::new()),
            )));
        }
        if zero_terminated {
            pointers.push(std::ptr::null_mut());
        }
        let storage = if self.ownership.is_borrowed() {
            let ptr = pointers.as_mut_ptr().cast::<c_void>();
            ffi::StashStorage::new(ptr, ffi::StashData::NestedArray(items, pointers))
        } else {
            let ptr = unsafe {
                glib::ffi::g_memdup2(pointers.as_ptr().cast(), size_of_val(pointers.as_slice()))
            };
            ffi::StashStorage::new(ptr, ffi::StashData::NestedArray(items, Vec::new()))
                .with_pending_transfer(ptr, ffi::ReleaseKind::GFree)
        };
        Ok(ffi::Stash::Storage(storage))
    }

    /// Decodes the `len` elements at `data` into the value the runtime reads the array from: a
    /// typed array of numbers, one text of strings, or an array of the elements.
    #[allow(clippy::cast_ptr_alignment)]
    fn decode_contiguous<'e>(
        &self,
        env: &'e Env,
        codec: ItemCodec,
        data: *const u8,
        len: usize,
        read: ArrayRead,
    ) -> anyhow::Result<Unknown<'e>> {
        if len == 0 || data.is_null() {
            return build_js_array(env, Vec::new());
        }
        if let Some(stride) = self.inline_element_size() {
            return build_js_array(env, self.decode_inline(env, stride, data, len, read)?);
        }
        value::checked_array_length(len)?;
        if len >= PACKED_ARRAY_MIN_LEN
            && let Some(kind) = codec.number_view()
        {
            // SAFETY: the array holds `len` elements of this item codec at `data`.
            let bytes = unsafe { std::slice::from_raw_parts(data, len * codec.element_size()) };
            return Ok(value::js_typed_array(env, kind, len, bytes)?);
        }

        let numbers_to_unknowns = |numbers: Vec<f64>| -> anyhow::Result<Vec<Unknown<'e>>> {
            numbers
                .into_iter()
                .map(|n| Ok(n.into_unknown(env)?))
                .collect()
        };
        let values = match codec {
            ItemCodec::Integer(kind) => {
                numbers_to_unknowns(unsafe { kind.checked_read_slice(data, len, "array element") }?)
            }
            ItemCodec::BigInt(kind) => unsafe { kind.read_slice(data, len) }
                .into_iter()
                .map(|v| super::bigint::bigint_to_unknown(env, v))
                .collect(),
            ItemCodec::Float(FloatCodec::F32) => (0..len)
                .map(|index| {
                    let value = unsafe {
                        data.add(index * size_of::<f32>())
                            .cast::<f32>()
                            .read_unaligned()
                    };
                    Ok(f64::from(value).into_unknown(env)?)
                })
                .collect(),
            ItemCodec::Float(FloatCodec::F64) => (0..len)
                .map(|index| {
                    let value = unsafe {
                        data.add(index * size_of::<f64>())
                            .cast::<f64>()
                            .read_unaligned()
                    };
                    Ok(value.into_unknown(env)?)
                })
                .collect(),
            ItemCodec::Pointer | ItemCodec::Bytes => {
                let items: Vec<*mut c_void> = (0..len)
                    .map(|index| unsafe {
                        data.add(index * size_of::<*mut c_void>())
                            .cast::<*mut c_void>()
                            .read_unaligned()
                    })
                    .collect();
                return self.decode_ptr_items(env, &items, read);
            }
        };
        build_js_array(env, values?)
    }

    /// Decodes the elements `items` point to, passing strings of text to the runtime as one text
    /// that holds them separated by NULs when there are enough of them and none is null.
    fn decode_ptr_items<'e>(
        &self,
        env: &'e Env,
        items: &[*mut c_void],
        read: ArrayRead,
    ) -> anyhow::Result<Unknown<'e>> {
        if let Codec::Bytes(bytes) = &*self.item_codec
            && bytes.is_text
            && items.len() >= PACKED_ARRAY_MIN_LEN
            && items.iter().all(|item| !item.is_null())
        {
            let texts: Vec<&[u8]> = items
                .iter()
                // SAFETY: a string array's elements that are not null point at NUL-terminated
                // strings, which stay valid until they are released below.
                .map(|&item| unsafe { CStr::from_ptr(item.cast::<c_char>()) }.to_bytes())
                .collect();
            let text = value::text::array_to_js(env, &texts);
            if !read.borrows_items() && bytes.ownership.is_full() {
                for &item in items {
                    // SAFETY: the array owns each of its strings, and nothing reads them anymore.
                    unsafe { glib::ffi::g_free(item) };
                }
            }
            return Ok(text?);
        }
        let values = items
            .iter()
            .map(|&item| self.decode_array_item(env, item, read))
            .collect::<anyhow::Result<_>>()?;
        build_js_array(env, values)
    }

    fn buffer_view_stash(
        &self,
        view: &TypedView,
        expected_length: Option<usize>,
        encoding: ViewEncoding,
    ) -> anyhow::Result<ffi::Stash> {
        anyhow::ensure!(
            encoding == ViewEncoding::Copy || self.ownership.is_borrowed(),
            ArgumentTypeError(
                "An array that native code frees cannot be lent from an ArrayBufferView".to_owned()
            )
        );
        if let Some(length) = expected_length {
            anyhow::ensure!(
                view.length() == length,
                ArgumentRangeError(format!(
                    "Expected a view of exactly {length} elements for a fixed-size array, got {}",
                    view.length()
                ))
            );
        }
        let codec = self.item_codec("array")?;
        anyhow::ensure!(
            codec.accepts_buffer_view(view.kind()),
            ArgumentTypeError(format!(
                "A {} cannot supply {} array elements",
                view.kind(),
                self.item_codec
            ))
        );
        if self.zero_terminated || view.length() == 0 {
            // The terminator cannot be written into the JavaScript buffer, so a zero-terminated
            // array always gives the callee a copy with one zero element past the view.
            return self.finish_scalar_storage(terminated_view_storage(view));
        }
        match encoding {
            ViewEncoding::Lent => super::view_lending::lend(view),
            ViewEncoding::Copy => self.finish_scalar_storage(owned_view_storage(view)),
        }
    }

    fn decode_ptr_item<'e>(
        &self,
        env: &'e Env,
        item_ptr: *mut c_void,
    ) -> anyhow::Result<Unknown<'e>> {
        if matches!(&*self.item_codec, Codec::BigInt(_)) {
            return unsafe {
                self.item_codec
                    .read(env, ReadCtx::value(item_ptr, "pointer array element"))
            };
        }

        // A container whose nodes hold one pointer each stores a whole-number element in the
        // slot itself, the way `GPOINTER_TO_INT` reads it back, rather than pointing at it.
        if let Some(stash) = self.pointer_word_stash(item_ptr)? {
            return self.item_codec.decode(env, &stash);
        }

        self.item_codec.decode(env, &ffi::Stash::Ptr(item_ptr))
    }

    fn pointer_word_stash(&self, item_ptr: *mut c_void) -> anyhow::Result<Option<ffi::Stash>> {
        Ok(match ItemCodec::from_codec(&self.item_codec) {
            Some(ItemCodec::Integer(kind)) => {
                Some(kind.checked_to_stash(kind.number_from_ptr_raw(item_ptr, "list element")?)?)
            }
            _ => None,
        })
    }

    fn decode_borrowed_item<'e>(
        &self,
        env: &'e Env,
        item_ptr: *mut c_void,
    ) -> anyhow::Result<Unknown<'e>> {
        let decoded = unsafe {
            self.item_codec
                .read(env, ReadCtx::value(item_ptr, "array element"))
        }?;
        if !item_ptr.is_null() && self.item_codec.is_handle_backed() {
            let handle = value::read_handle(decoded)?;
            Ok(value::handle_to_unknown(env, handle.retain_owned()?)?)
        } else {
            Ok(decoded)
        }
    }

    fn decode_array_item<'e>(
        &self,
        env: &'e Env,
        item_ptr: *mut c_void,
        read: ArrayRead,
    ) -> anyhow::Result<Unknown<'e>> {
        if read.borrows_items()
            && (self.item_codec.is_handle_backed()
                || matches!(&*self.item_codec, Codec::Bytes(_) | Codec::Array(_)))
        {
            self.decode_borrowed_item(env, item_ptr)
        } else {
            self.decode_ptr_item(env, item_ptr)
        }
    }

    fn decode_ptr_iter<'e>(
        &self,
        env: &'e Env,
        ptrs: impl Iterator<Item = *mut c_void>,
        read: ArrayRead,
        release: impl FnOnce(),
    ) -> anyhow::Result<Unknown<'e>> {
        let items: Vec<*mut c_void> = ptrs.collect();
        let decoded = self.decode_ptr_items(env, &items, read);
        release();
        decoded
    }
}
