use super::super::prelude::*;
use super::container::{ArrayContainer, ArrayRead, BufferViewSupport};
use super::null_terminated::NullTerminatedArrayEncoder;
use super::{ArrayCodec, ArrayItems};
use crate::ffi::codec::ArgumentRangeError;

#[derive(Debug, Clone)]
pub(crate) struct FixedArrayCodec {
    fixed_size: u32,
}

impl FixedArrayCodec {
    pub(super) fn new(fixed_size: u32) -> Self {
        Self { fixed_size }
    }

    pub(super) fn extent(&self) -> usize {
        self.fixed_size as usize
    }
}

impl ArrayContainer for FixedArrayCodec {
    fn encode(
        &self,
        codec: &ArrayCodec,
        env: Env,
        items: ArrayItems<'_, '_>,
    ) -> anyhow::Result<ffi::Stash> {
        let expected = self.fixed_size as usize;
        anyhow::ensure!(
            items.len() == expected,
            ArgumentRangeError(format!(
                "Expected an array of exactly {expected} elements for a fixed-size array, got {}",
                items.len()
            ))
        );

        codec.encode_items(env, &NullTerminatedArrayEncoder, items)
    }

    fn decode<'e>(
        &self,
        codec: &ArrayCodec,
        env: &'e Env,
        stash: &ffi::Stash,
        read: ArrayRead,
    ) -> anyhow::Result<Unknown<'e>> {
        codec.decode_length_bounded(env, self.name(), stash, self.fixed_size as usize, read)
    }

    fn buffer_view_support(&self) -> BufferViewSupport {
        BufferViewSupport::Contiguous(Some(self.fixed_size as usize))
    }

    fn name(&self) -> &'static str {
        "fixed array"
    }
}
