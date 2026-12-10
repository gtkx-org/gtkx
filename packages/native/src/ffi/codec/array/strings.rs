use super::super::prelude::*;
use crate::ffi::codec::with_bytes;
use crate::value::{TypedView, ViewKind};

/// The strings of an array argument, copied out of JavaScript into one allocation in which each
/// ends with a NUL.
#[derive(Debug, Default)]
pub(super) struct ByteStrings {
    bytes: Vec<u8>,
    starts: Vec<usize>,
}

impl ByteStrings {
    /// Splits the strings the runtime packs into one `Uint8Array`, each followed by a NUL.
    pub(super) fn unpack(view: &TypedView) -> anyhow::Result<Self> {
        anyhow::ensure!(
            view.kind() == ViewKind::Uint8,
            "Expected a Uint8Array of NUL-terminated strings, got a {}",
            view.kind()
        );
        let bytes = view.to_vec::<u8>();
        anyhow::ensure!(
            bytes.last().is_none_or(|&last| last == 0),
            "Packed strings must each end with a NUL"
        );
        let mut starts = Vec::new();
        let mut start = 0;
        for (end, _) in bytes.iter().enumerate().filter(|&(_, &byte)| byte == 0) {
            starts.push(start);
            start = end + 1;
        }
        Ok(Self { bytes, starts })
    }

    /// Copies an array of `Uint8Array` strings, refusing one that holds a NUL.
    pub(super) fn from_items(items: &[Unknown<'_>]) -> anyhow::Result<Self> {
        let mut strings = Self::default();
        for &item in items {
            with_bytes(item, |bytes| {
                anyhow::ensure!(!bytes.contains(&0), "A string array element holds a NUL");
                strings.starts.push(strings.bytes.len());
                strings.bytes.extend_from_slice(bytes);
                strings.bytes.push(0);
                Ok(())
            })?
            .ok_or_else(|| anyhow::anyhow!("Expected Uint8Array"))?;
        }
        Ok(strings)
    }

    pub(super) fn len(&self) -> usize {
        self.starts.len()
    }

    /// The bytes with a pointer to each string in them, valid for as long as the bytes are.
    pub(super) fn into_parts(mut self) -> (Vec<u8>, Vec<*mut c_void>) {
        let base = self.bytes.as_mut_ptr();
        // SAFETY: every start lies inside `bytes`.
        let pointers = self
            .starts
            .iter()
            .map(|&start| unsafe { base.add(start) }.cast::<c_void>())
            .collect();
        (self.bytes, pointers)
    }

    /// A copy of each string, which `g_free` releases.
    pub(super) fn dup_to_glib(&self) -> Vec<*mut c_void> {
        self.starts
            .iter()
            // SAFETY: each string starts inside `bytes` and ends with a NUL there.
            .map(|&start| unsafe { glib::ffi::g_strdup(self.bytes.as_ptr().add(start).cast()) })
            .map(<*mut std::ffi::c_char>::cast::<c_void>)
            .collect()
    }
}
