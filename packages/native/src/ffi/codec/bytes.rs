use std::ffi::{CStr, CString, c_char};
use std::rc::Rc;

use napi_derive::napi;

use super::prelude::*;
use crate::ffi::codec::ArgumentRangeError;

/// Copies `bytes` into a string that `g_free` releases, refusing bytes that hold a NUL.
pub fn bytes_to_glib_full(bytes: &[u8]) -> anyhow::Result<*mut c_char> {
    anyhow::ensure!(!bytes.contains(&0), "A string holds a NUL byte");
    // SAFETY: `bytes` holds `bytes.len()` readable bytes.
    Ok(unsafe { glib::ffi::g_strndup(bytes.as_ptr().cast(), bytes.len()) })
}

pub fn read_bytes(value: Unknown<'_>) -> anyhow::Result<Option<Vec<u8>>> {
    with_bytes(value, |bytes| Ok(bytes.to_vec()))
}

/// Runs `read` on the bytes of the `Uint8Array` in `value`, or returns `None` for `null`.
pub(crate) fn with_bytes<T>(
    value: Unknown<'_>,
    read: impl FnOnce(&[u8]) -> anyhow::Result<T>,
) -> anyhow::Result<Option<T>> {
    if matches!(value.get_type()?, ValueType::Null | ValueType::Undefined) {
        return Ok(None);
    }
    let env = Env::from(value.value().env);
    let view = value::TypedView::from_unknown(&env, value)?
        .ok_or_else(|| anyhow::anyhow!("Expected Uint8Array"))?;
    anyhow::ensure!(view.kind() == value::ViewKind::Uint8, "Expected Uint8Array");
    if view.ptr().is_null() {
        return read(&[]).map(Some);
    }
    // SAFETY: the view holds `byte_length` bytes, which stay in place while `read` runs, since no
    // JavaScript runs before it returns.
    read(unsafe { std::slice::from_raw_parts(view.ptr().cast::<u8>(), view.byte_length()) })
        .map(Some)
}

/// What an integer argument counts in the string it measures.
#[napi(string_enum = "lowercase")]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum StringLengthUnit {
    #[default]
    Bytes,
    Characters,
}

/// The negative lengths a callee reads as the whole string rather than as a count: any negative
/// value, or `-1` alone.
#[napi(string_enum = "camelCase")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WholeString {
    Negative,
    MinusOne,
}

/// An integer argument that holds the length of a string argument, counted from the start of the
/// string or from the offset another argument holds. A call refuses a length that runs past the
/// end of the string it passes, and a negative length unless `whole_string` accepts it. A callback
/// receives the string as far as the length reaches, or to its terminator when the length is
/// negative.
#[napi(object, object_to_js = false)]
#[derive(Debug, Clone, Copy)]
pub struct StringLength {
    /// The argument holding the length.
    pub index: u32,
    /// What the length counts, bytes when absent.
    pub unit: Option<StringLengthUnit>,
    /// The negative lengths that mean the whole string.
    pub whole_string: Option<WholeString>,
    /// The argument holding the offset, in the same unit, the length counts from.
    pub offset_index: Option<u32>,
}

impl StringLength {
    /// The lengths a call checks, each with the position of the string argument it measures.
    pub(crate) fn for_call(arg_codecs: &[super::Codec]) -> Vec<(usize, Self)> {
        arg_codecs
            .iter()
            .enumerate()
            .flat_map(|(index, codec)| match codec {
                super::Codec::Bytes(bytes) => bytes
                    .lengths
                    .iter()
                    .map(|&length| (index, length))
                    .collect(),
                _ => Vec::new(),
            })
            .collect()
    }

    fn argument(args: &[ffi::Stash], index: u32, label: &str) -> anyhow::Result<i128> {
        args.get(index as usize)
            .ok_or_else(|| {
                anyhow::anyhow!("{label}: a string length refers to a missing arg {index}")
            })?
            .to_integer()
    }

    /// Refuses the length `args` give this bound when it runs past the end of `text`.
    pub(crate) fn check(
        &self,
        text: &[u8],
        args: &[ffi::Stash],
        label: &str,
    ) -> anyhow::Result<()> {
        let integer = |index: u32| Self::argument(args, index, label);
        let extent = match self.unit.unwrap_or_default() {
            StringLengthUnit::Bytes => text.len(),
            StringLengthUnit::Characters => {
                text.iter().filter(|&&byte| byte & 0xc0 != 0x80).count()
            }
        };
        let extent = i128::try_from(extent)?;
        let length = integer(self.index)?;
        let offset = self.offset_index.map_or(Ok(0), integer)?;
        let fits = if length < 0 {
            let is_whole = match self.whole_string {
                Some(WholeString::Negative) => true,
                Some(WholeString::MinusOne) => length == -1,
                None => false,
            };
            is_whole && (0..=extent).contains(&offset)
        } else {
            offset >= 0 && offset.checked_add(length).is_some_and(|end| end <= extent)
        };
        anyhow::ensure!(
            fits,
            ArgumentRangeError(format!(
                "{label}: arg {} gives a length of {length} from {offset}, but the string in it holds {extent}",
                self.index
            ))
        );
        Ok(())
    }

    /// How many bytes of `text` the length `args` give this bound reaches, from the start of the
    /// string, stopping early at a terminator. A negative length or offset reaches the terminator.
    ///
    /// # Safety
    ///
    /// `text` must point to a string that holds the units the length counts, or that is
    /// NUL-terminated before their end.
    unsafe fn passed_bytes(&self, text: *const u8, args: &[ffi::Stash]) -> anyhow::Result<usize> {
        let integer = |index: u32| Self::argument(args, index, "callback");
        let length = usize::try_from(integer(self.index)?);
        let offset = usize::try_from(self.offset_index.map_or(Ok(0), integer)?);
        let units = length
            .ok()
            .zip(offset.ok())
            .and_then(|(length, offset)| length.checked_add(offset));
        // SAFETY: each read below stops at the first terminator or at the end of `units` units,
        // which the caller guarantees `text` holds.
        unsafe {
            Ok(match (units, self.unit.unwrap_or_default()) {
                (None, _) => CStr::from_ptr(text.cast::<c_char>()).to_bytes().len(),
                (Some(units), StringLengthUnit::Bytes) => {
                    libc::strnlen(text.cast::<c_char>(), units)
                }
                (Some(units), StringLengthUnit::Characters) => {
                    let mut end = 0;
                    for _ in 0..units {
                        let lead = *text.add(end);
                        if lead == 0 {
                            break;
                        }
                        end += 1;
                        for _ in 1..lead.leading_ones() {
                            if *text.add(end) & 0xc0 != 0x80 {
                                break;
                            }
                            end += 1;
                        }
                    }
                    end
                }
            })
        }
    }
}

#[derive(Debug, Clone)]
pub struct BytesCodec {
    pub ownership: Ownership,
    pub length: Option<usize>,
    /// Whether the instance holding a written slot owns the string in it. Only then is the string a
    /// write displaces released, which a `const char *` field the record does not own must not be.
    pub has_owned_storage: bool,
    /// The arguments that hold the length of this string, which a call checks against it and a
    /// callback reads it to.
    pub lengths: Rc<[StringLength]>,
    /// Whether the runtime decodes the bytes as text, so that they reach it through the text buffer.
    pub is_text: bool,
}

impl BytesCodec {
    /// Hands `bytes` to JavaScript, through the text buffer when they are text.
    pub(crate) fn to_js<'e>(&self, env: &'e Env, bytes: &[u8]) -> Result<Unknown<'e>> {
        if self.is_text {
            value::text::to_js(env, bytes)
        } else {
            // SAFETY: `bytes` is a slice, so its pointer reaches `bytes.len()` readable bytes.
            unsafe { value::js_byte_array(env, bytes.as_ptr(), bytes.len()) }
        }
    }

    /// The bytes of a string this codec encoded into `stash`, without its terminator.
    pub(crate) fn encoded_text(stash: &ffi::Stash) -> anyhow::Result<&[u8]> {
        let ptr = stash.as_ptr("string")?;
        if ptr.is_null() {
            return Ok(&[]);
        }
        // SAFETY: encoding a string leaves a NUL-terminated copy that the stash keeps alive.
        Ok(unsafe { CStr::from_ptr(ptr.cast::<c_char>()) }.to_bytes())
    }

    /// Decodes the first `measure(text)` bytes of the string in `stash`, releasing it when this
    /// codec owns it.
    fn decode_measured<'e>(
        &self,
        env: &'e Env,
        stash: &ffi::Stash,
        measure: impl FnOnce(*const u8) -> anyhow::Result<usize>,
    ) -> anyhow::Result<Unknown<'e>> {
        self.decode_call_non_null(env, stash, "string", |str_ptr| {
            let text = str_ptr.cast::<u8>().cast_const();
            let length = measure(text)?;
            // SAFETY: `measure` reaches no further than the string's terminator or the length C
            // passed it with.
            let bytes = self.to_js(env, unsafe { std::slice::from_raw_parts(text, length) });
            if self.ownership.is_full() {
                unsafe { glib::ffi::g_free(str_ptr) };
            }
            Ok(bytes?)
        })
    }
}

impl Encoder for BytesCodec {
    fn owned_release(&self) -> anyhow::Result<Option<ffi::ReleaseKind>> {
        Ok(self.ownership.is_full().then_some(ffi::ReleaseKind::GFree))
    }

    fn encode(&self, _env: &Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        if self.ownership.is_full() {
            let Some(glib_ptr) = with_bytes(value, bytes_to_glib_full)? else {
                return Ok(ffi::Stash::Ptr(std::ptr::null_mut()));
            };
            Ok(full_transfer_stash(
                glib_ptr.cast::<c_void>(),
                ffi::ReleaseKind::GFree,
            ))
        } else {
            let Some(cstring) = with_bytes(value, |bytes| Ok(CString::new(bytes)?))? else {
                return Ok(ffi::Stash::Ptr(std::ptr::null_mut()));
            };
            let ptr = cstring.as_ptr() as *mut c_void;
            Ok(ffi::Stash::Storage(ffi::StashStorage::new(
                ptr,
                ffi::StashData::CString(cstring),
            )))
        }
    }
}

impl Decoder for BytesCodec {
    fn decode_call<'e>(&self, env: &'e Env, stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        self.decode_measured(env, stash, |text| {
            Ok(unsafe { CStr::from_ptr(text.cast::<c_char>()) }
                .to_bytes()
                .len())
        })
    }

    fn decode_with_context<'e>(
        &self,
        env: &'e Env,
        stash: &ffi::Stash,
        ffi_args: &[ffi::Stash],
        _arg_codecs: &[super::Codec],
    ) -> anyhow::Result<Unknown<'e>> {
        if self.lengths.is_empty() {
            return self.decode_call(env, stash);
        }
        self.decode_measured(env, stash, |text| {
            self.lengths
                .iter()
                .try_fold(usize::MAX, |shortest, length| {
                    // SAFETY: C passes the string with the lengths its sibling arguments hold.
                    let passed = unsafe { length.passed_bytes(text, ffi_args) }?;
                    Ok(shortest.min(passed))
                })
        })
    }

    read_value_non_null!(|self, env, ptr, transfer| {
        let source = unsafe { CStr::from_ptr(ptr.cast::<c_char>()) }.to_bytes();
        let bytes = self.to_js(env, source);
        if transfer.is_full() {
            unsafe { glib::ffi::g_free(ptr) };
        }
        Ok(bytes?)
    });
}

impl PtrWriter for BytesCodec {
    fn write_return_to_ptr(
        &self,
        _env: &Env,
        ret: ffi::Slot,
        value: &std::result::Result<Unknown<'_>, ()>,
    ) {
        let ptr = match value {
            Ok(unknown) => with_bytes(*unknown, bytes_to_glib_full)
                .ok()
                .flatten()
                .map_or(std::ptr::null_mut(), <*mut c_char>::cast::<c_void>),
            Err(()) => std::ptr::null_mut(),
        };
        unsafe { ret.store(ptr) };
    }

    fn write_value_to_ptr(
        &self,
        _env: &Env,
        slot: ffi::Slot,
        value: Unknown<'_>,
        init: SlotInit,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        let new_ptr = with_bytes(value, bytes_to_glib_full)?
            .map_or(std::ptr::null_mut(), <*mut c_char>::cast::<c_void>);
        let displaces =
            init.is_initialized() && (self.has_owned_storage || self.ownership.is_full());
        let old_ptr = if displaces {
            unsafe { slot.swap(new_ptr) }
        } else {
            unsafe { slot.store(new_ptr) };
            std::ptr::null_mut()
        };
        if !old_ptr.is_null() {
            unsafe { glib::ffi::g_free(old_ptr) };
        }
        if self.ownership.is_borrowed() {
            return Ok(Some(ffi::PendingTransfer::new(
                new_ptr,
                ffi::ReleaseKind::GFree,
            )));
        }
        Ok(None)
    }
}
