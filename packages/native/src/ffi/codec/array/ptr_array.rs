use std::borrow::Cow;

use super::super::prelude::*;
use super::container::{ArrayContainer, ArrayRead, ElementOwnership};
use super::item::ItemCodec;
use super::{ArrayCodec, ArrayItems, ArrayKindEncoder, ByteStrings, transfer_items};
use crate::ffi::codec::Codec;
use crate::ffi::{StashData, StashStorage};

fn element_count(len: usize) -> anyhow::Result<u32> {
    u32::try_from(len)
        .map_err(|_| anyhow::anyhow!("GPtrArray length {len} does not fit in a guint"))
}

#[derive(Debug, Clone)]
pub(crate) struct GPtrArrayCodec;

impl GPtrArrayCodec {
    pub(super) fn items(ptr: *mut c_void) -> impl Iterator<Item = *mut c_void> {
        let ptr_array = ptr.cast::<glib::ffi::GPtrArray>();
        let len = unsafe { (*ptr_array).len as usize };
        let pdata = unsafe { (*ptr_array).pdata };
        (0..len).map(move |i| unsafe { *pdata.add(i) })
    }
}

impl ArrayContainer for GPtrArrayCodec {
    fn encode(
        &self,
        codec: &ArrayCodec,
        env: Env,
        items: ArrayItems<'_, '_>,
    ) -> anyhow::Result<ffi::Stash> {
        // Every slot of a GPtrArray holds one pointer, so an element the encoder would lay out
        // contiguously instead has no representation here.
        anyhow::ensure!(
            codec.inline_element_size().is_none()
                && !matches!(
                    ItemCodec::from_codec(&codec.item_codec),
                    Some(ItemCodec::Float(_))
                ),
            "A GPtrArray cannot carry {} elements: every slot holds one pointer",
            codec.item_codec
        );

        let encoder = GPtrArrayEncoder {
            elements: if codec.ownership.is_borrowed()
                && codec.element_ownership == ElementOwnership::Separate
            {
                codec.item_codec.lent_element()
            } else {
                codec.item_codec.transferred()
            },
        };
        codec.encode_items(env, &encoder, items)
    }

    fn decode<'e>(
        &self,
        codec: &ArrayCodec,
        env: &'e Env,
        stash: &ffi::Stash,
        read: ArrayRead,
    ) -> anyhow::Result<Unknown<'e>> {
        let Some(ptr) = stash.as_non_null_ptr("GPtrArray")? else {
            return Ok(value::js_null(env)?);
        };

        let ptr_array = ptr.cast::<glib::ffi::GPtrArray>();
        let is_full = read.transfer().is_full();
        codec.decode_ptr_iter(env, Self::items(ptr), read, move || {
            if is_full {
                unsafe { glib::ffi::g_ptr_array_unref(ptr_array) };
            }
        })
    }

    fn name(&self) -> &'static str {
        "GPtrArray"
    }
}

/// Builds the `GPtrArray` a call or a callback hands over. The array owns the elements put into
/// it, a copy of or a reference to each, and its free function releases them however the callee
/// lets it go; an array lent to C only lends a record this side cannot copy. The strings it holds
/// are copies it frees either way.
struct GPtrArrayEncoder<'c> {
    /// The codec of the elements the array holds.
    elements: Cow<'c, Codec>,
}

impl GPtrArrayEncoder<'_> {
    fn build(
        ptrs: &[*mut c_void],
        element_free: glib::ffi::GDestroyNotify,
        ownership: Ownership,
    ) -> anyhow::Result<ffi::Stash> {
        let ptr_array =
            unsafe { glib::ffi::g_ptr_array_new_full(element_count(ptrs.len())?, element_free) };
        for &ptr in ptrs {
            unsafe { glib::ffi::g_ptr_array_add(ptr_array, ptr) };
        }

        let should_free = ownership.is_borrowed();
        let storage = StashStorage::new(
            ptr_array.cast::<c_void>(),
            StashData::GPtrArray(ffi::GPtrArrayData {
                ptr: ptr_array,
                should_free,
            }),
        );

        Ok(finalize_container_stash(
            storage,
            should_free,
            Vec::new(),
            ffi::ReleaseKind::GPtrArrayUnref,
        ))
    }
}

impl ArrayKindEncoder for GPtrArrayEncoder<'_> {
    fn encode_byte_strings(
        &self,
        strings: ByteStrings,
        _dup_items: bool,
        ownership: Ownership,
    ) -> anyhow::Result<ffi::Stash> {
        Self::build(&strings.dup_to_glib(), Some(glib::ffi::g_free), ownership)
    }

    fn encode_handles(
        &self,
        handles: Vec<crate::handle::Handle>,
        _item_codec: &Codec,
        ownership: Ownership,
    ) -> anyhow::Result<ffi::Stash> {
        let element_free = self.elements.transfer_destroy()?;
        let (ptrs, acquired) = transfer_items(&handles, &self.elements, "GPtrArray")?;
        let stash = Self::build(&ptrs, element_free, ownership)?;
        for transfer in acquired {
            transfer.disarm();
        }

        Ok(stash)
    }

    fn holds_pointer_slots(&self) -> bool {
        true
    }

    fn encode_pointer_words(
        &self,
        words: Vec<*mut c_void>,
        ownership: Ownership,
    ) -> anyhow::Result<ffi::Stash> {
        Self::build(&words, None, ownership)
    }
}
