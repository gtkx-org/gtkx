use super::super::prelude::*;
use super::{ArrayCodec, ArrayContainerCodec};
use crate::ffi::codec::{ArgumentRangeError, Codec};

/// Where an array whose element count another argument holds comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CountedArray {
    /// The argument at this position.
    Argument(usize),
    /// The value a callback returns.
    Return,
}

/// An argument that holds the element count of arrays this side encodes, and those arrays. The
/// count is taken from the encoded arrays, never from a value JavaScript states beside them.
#[derive(Debug, Clone)]
pub(crate) struct ArrayCount {
    pub(crate) length_index: usize,
    /// The arrays whose encoded length is the count, which must all have the same length.
    pub(crate) arrays: Vec<CountedArray>,
    /// The arguments of arrays the caller allocates for the callee to fill, which must hold at
    /// least the count.
    pub(crate) allocations: Vec<usize>,
}

impl ArrayCount {
    fn entry(counts: &mut Vec<Self>, length_index: usize) -> &mut Self {
        let position = counts
            .iter()
            .position(|count| count.length_index == length_index)
            .unwrap_or_else(|| {
                counts.push(Self {
                    length_index,
                    arrays: Vec::new(),
                    allocations: Vec::new(),
                });
                counts.len() - 1
            });
        &mut counts[position]
    }

    /// Whether the count stands in for a value JavaScript would otherwise supply. Only a count
    /// that sizes caller-allocated arrays alone is given by JavaScript, to size the allocation.
    pub(crate) fn replaces_input(&self) -> bool {
        !self.arrays.is_empty()
    }

    /// The counts a call writes: those of input and inout arrays, which JavaScript does not pass,
    /// and the capacities of arrays the caller allocates.
    pub(crate) fn for_call(arg_codecs: &[Codec]) -> Vec<Self> {
        let mut counts = Vec::new();
        for (index, codec) in arg_codecs.iter().enumerate() {
            match codec {
                Codec::Array(array) => {
                    if let Some(length_index) = array.size_param_index() {
                        Self::entry(&mut counts, length_index)
                            .arrays
                            .push(CountedArray::Argument(index));
                    }
                }
                Codec::Ref(reference) => match reference.inner_codec() {
                    Codec::Array(array) if array.caller_allocated => {
                        if let Some(length_index) = array.size_param_index() {
                            Self::entry(&mut counts, length_index)
                                .allocations
                                .push(index);
                        }
                    }
                    Codec::Array(array) if reference.is_inout() => {
                        if let Some(length_index) = array.size_param_index() {
                            Self::entry(&mut counts, length_index)
                                .arrays
                                .push(CountedArray::Argument(index));
                        }
                    }
                    _ => {}
                },
                _ => {}
            }
        }
        counts
    }

    /// The counts a callback writes: those of the arrays it returns and writes back through its
    /// output arguments.
    pub(crate) fn for_callback(arg_codecs: &[Codec], return_codec: &Codec) -> Vec<Self> {
        let mut counts = Vec::new();
        if let Codec::Array(array) = return_codec
            && let Some(length_index) = array.size_param_index()
        {
            Self::entry(&mut counts, length_index)
                .arrays
                .push(CountedArray::Return);
        }
        for (index, codec) in arg_codecs.iter().enumerate() {
            if let Codec::Ref(reference) = codec
                && let Codec::Array(array) = reference.inner_codec()
                && !array.caller_allocated
                && let Some(length_index) = array.size_param_index()
            {
                Self::entry(&mut counts, length_index)
                    .arrays
                    .push(CountedArray::Argument(index));
            }
        }
        counts
    }

    /// The element count a call passes: the length its arrays were encoded with, which they must
    /// share and every caller-allocated array must have room for, or the capacity of the
    /// caller-allocated arrays when no other array shares the count.
    pub(crate) fn call_extent(
        &self,
        extents: &[Option<usize>],
        label: &str,
    ) -> anyhow::Result<usize> {
        let extent_of = |index: usize| {
            extents.get(index).copied().flatten().ok_or_else(|| {
                anyhow::anyhow!(
                    "{label}: an array counted by arg {} has no encoded length",
                    self.length_index
                )
            })
        };
        let mut shared = None;
        for array in &self.arrays {
            let CountedArray::Argument(index) = *array else {
                anyhow::bail!("{label}: a call has no returned array to count");
            };
            let extent = extent_of(index)?;
            match shared {
                Some(first) if first != extent => {
                    return Err(ArgumentRangeError(format!(
                        "{label}: arrays that share one count must have the same length, got {first} and {extent}"
                    ))
                    .into());
                }
                _ => shared = Some(extent),
            }
        }
        let capacities = self
            .allocations
            .iter()
            .map(|&index| extent_of(index))
            .collect::<anyhow::Result<Vec<_>>>()?;
        let Some(count) = shared else {
            return capacities
                .into_iter()
                .min()
                .ok_or_else(|| anyhow::anyhow!("{label}: a count without arrays"));
        };
        if let Some(capacity) = capacities.into_iter().find(|&capacity| capacity < count) {
            return Err(ArgumentRangeError(format!(
                "{label}: an array the caller allocates holds {capacity} elements, fewer than the {count} the call passes"
            ))
            .into());
        }
        Ok(count)
    }

    /// The element count C may read from every array a callback wrote, the shortest of their
    /// lengths.
    pub(crate) fn written_extent(&self, extents: &[(CountedArray, usize)]) -> Option<usize> {
        self.arrays
            .iter()
            .filter_map(|array| {
                extents
                    .iter()
                    .find_map(|(written, extent)| (written == array).then_some(*extent))
            })
            .min()
    }
}

impl ArrayCodec {
    /// The argument that holds this array's element count, for an array sized by one.
    pub(crate) fn size_param_index(&self) -> Option<usize> {
        match &self.container {
            ArrayContainerCodec::Sized(sized) => Some(sized.size_param_index as usize),
            _ => None,
        }
    }

    /// Whether the callee reads nothing of this array when it is empty: it is given the count, and
    /// no zero element ends the array.
    pub(crate) fn is_unread_when_empty(&self) -> bool {
        self.size_param_index().is_some() && !self.zero_terminated
    }

    /// The number of elements an allocation of `byte_len` bytes holds for this caller-allocated
    /// array, leaving out the zero element a zero-terminated array keeps past its count.
    pub(crate) fn allocated_capacity(&self, byte_len: usize) -> anyhow::Result<usize> {
        let slots = byte_len / self.element_stride()?;
        Ok(slots.saturating_sub(usize::from(self.zero_terminated)))
    }
}

impl Codec {
    /// Encodes an element count into an argument of this integer type, refusing a count the type
    /// cannot hold.
    pub(crate) fn count_stash(&self, count: usize) -> anyhow::Result<ffi::Stash> {
        let out_of_range = || {
            ArgumentRangeError(format!(
                "An array of {count} elements is too long for its count argument"
            ))
        };
        match self {
            Self::Integer(kind) => u32::try_from(count)
                .ok()
                .and_then(|count| kind.checked_to_stash(f64::from(count)).ok())
                .ok_or_else(|| out_of_range().into()),
            Self::BigInt(kind) => i128::try_from(count)
                .ok()
                .and_then(|count| kind.checked_to_stash(count).ok())
                .ok_or_else(|| out_of_range().into()),
            Self::Ref(reference) if reference.inner_codec().is_scalar() => {
                let inner = reference.inner_codec();
                let size = inner
                    .field_size()
                    .ok_or_else(|| anyhow::anyhow!("An element count has no storage size"))?;
                let mut buffer = vec![0u8; size];
                // SAFETY: `buffer` holds `size` writable bytes, the width of the count's type.
                unsafe {
                    inner
                        .count_stash(count)?
                        .write_scalar_to_ptr(buffer.as_mut_ptr().cast())?;
                }
                let ptr = buffer.as_mut_ptr().cast::<c_void>();
                Ok(ffi::Stash::Storage(ffi::StashStorage::new(
                    ptr,
                    ffi::StashData::Buffer(buffer),
                )))
            }
            other => anyhow::bail!("An element count cannot be passed as {other}"),
        }
    }
}
