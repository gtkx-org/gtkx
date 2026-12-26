use std::cell::RefCell;

use napi::Env;
use napi::bindgen_prelude::*;

use super::{ClosureHandle, TypedView};

const TEXT_BUFFER_BYTES: u32 = 65_536;
/// Where text starts, past the little-endian `u32` that holds the end of the space in use.
const TEXT_START: usize = size_of::<u32>();

/// The buffer strings cross the boundary through, shared with the runtime. Its first four bytes
/// hold the end of the space in use, as a little-endian `u32`. Each side takes space at that end,
/// and gives back what it took once nothing reads it anymore: the runtime when a call it made
/// returns, native code when a callback returns. Space is therefore given back in the reverse
/// order it was taken, so a call or a callback that runs while another one's text is in the
/// buffer writes past it.
struct TextBuffer {
    view: ClosureHandle,
    data: *mut u8,
    len: usize,
}

impl TextBuffer {
    /// Reads the `N` bytes at `offset` in one fetch, or returns `None` when they do not lie in the
    /// buffer.
    fn read<const N: usize>(&self, offset: usize) -> Option<[u8; N]> {
        if self.data.is_null() || offset.checked_add(N)? > self.len {
            return None;
        }
        // SAFETY: `data` is not null and `offset..offset + N` lies within the `len` bytes it
        // points to, which the retained view keeps alive and in place. A `[u8; N]` needs no
        // alignment, and a volatile read fetches the bytes once although JavaScript can write
        // them at the same time.
        Some(unsafe { self.data.add(offset).cast::<[u8; N]>().read_volatile() })
    }

    /// Copies `bytes` to `offset`, or returns `None` when they do not fit in the buffer there.
    fn write(&self, offset: usize, bytes: &[u8]) -> Option<()> {
        if self.data.is_null() || offset.checked_add(bytes.len())? > self.len {
            return None;
        }
        // SAFETY: as in `read`, `offset..offset + bytes.len()` lies within the buffer; the copy
        // forms no reference to the buffer, and `bytes`, which native code owns, does not
        // overlap it.
        unsafe {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), self.data.add(offset), bytes.len());
        }
        Some(())
    }

    fn end(&self) -> Option<usize> {
        self.read::<TEXT_START>(0)
            .map(|end| u32::from_le_bytes(end) as usize)
    }

    fn set_end(&self, end: usize) -> Option<()> {
        self.write(0, &u32::try_from(end).ok()?.to_le_bytes())
    }
}

thread_local! {
    static TEXT: RefCell<Option<TextBuffer>> = const { RefCell::new(None) };
}

/// Returns the `Uint8Array` strings cross the boundary through on this thread, creating it on
/// first use. It views a `SharedArrayBuffer`, which JavaScript can never detach, so its memory
/// stays where it is for as long as the view is retained.
pub fn install(env: &Env) -> Result<Unknown<'_>> {
    if let Some(view) = TEXT.with_borrow(|text| text.as_ref().map(|text| text.view.get(env))) {
        return view;
    }
    let global = env.get_global()?;
    let shared: Function<'_, u32, Unknown<'_>> = global.get_named_property("SharedArrayBuffer")?;
    let bytes: Function<'_, Unknown<'_>, Unknown<'_>> = global.get_named_property("Uint8Array")?;
    let view = bytes.new_instance(shared.new_instance(TEXT_BUFFER_BYTES)?)?;
    let typed = TypedView::from_unknown(env, view)?
        .filter(|view| view.is_shared() && !view.ptr().is_null())
        .ok_or_else(|| Error::from_reason("The text buffer must view a SharedArrayBuffer"))?;
    let text = TextBuffer {
        view: ClosureHandle::from_js_value(env, &view)?,
        data: typed.ptr().cast(),
        len: typed.byte_length().min(TEXT_BUFFER_BYTES as usize),
    };
    text.set_end(TEXT_START)
        .ok_or_else(|| Error::from_reason("The text buffer has no room for its end marker"))?;
    TEXT.set(Some(text));
    env.add_env_cleanup_hook((), |()| TEXT.set(None))?;
    Ok(view)
}

/// Passes `bytes` to the runtime as text: the offset of a copy followed by a NUL, written at the
/// end of the space in use in the text buffer, or a new `Uint8Array` when the buffer has no room.
pub fn to_js<'e>(env: &'e Env, bytes: &[u8]) -> Result<Unknown<'e>> {
    let offset = TEXT.with_borrow(|text| {
        let text = text.as_ref()?;
        let start = text.end().filter(|&start| start >= TEXT_START)?;
        let end = start.checked_add(bytes.len())?;
        text.write(start, bytes)?;
        text.write(end, &[0])?;
        text.set_end(end + 1)?;
        u32::try_from(start).ok()
    });
    match offset {
        Some(offset) => offset.into_unknown(env),
        // SAFETY: `bytes` is a slice, so its pointer reaches `bytes.len()` readable bytes.
        None => unsafe { super::js_byte_array(env, bytes.as_ptr(), bytes.len()) },
    }
}

/// Passes `texts` to the runtime as one text that holds them separated by NULs: the offset of its
/// length, a little-endian `u32` that the text follows, written at the end of the space in use in
/// the text buffer, or a new `Uint8Array` that holds the text when the buffer has no room.
pub fn array_to_js<'e>(env: &'e Env, texts: &[&[u8]]) -> Result<Unknown<'e>> {
    let joined = texts.join(&0);
    let offset = TEXT.with_borrow(|text| {
        let text = text.as_ref()?;
        let start = text.end().filter(|&start| start >= TEXT_START)?;
        let length = u32::try_from(joined.len()).ok()?.to_le_bytes();
        let end = start.checked_add(length.len())?.checked_add(joined.len())?;
        text.write(start, &length)?;
        text.write(start + length.len(), &joined)?;
        text.set_end(end)?;
        u32::try_from(start).ok()
    });
    match offset {
        Some(offset) => offset.into_unknown(env),
        // SAFETY: `joined` is a vector, so its pointer reaches `joined.len()` readable bytes.
        None => unsafe { super::js_byte_array(env, joined.as_ptr(), joined.len()) },
    }
}

/// Gives back, when dropped, the space in the text buffer taken since it was opened: the
/// arguments of a callback, and whatever the callback wrote past them.
pub struct TextFrame(Option<usize>);

impl TextFrame {
    #[must_use]
    pub fn open() -> Self {
        Self(TEXT.with_borrow(|text| text.as_ref().and_then(TextBuffer::end)))
    }
}

impl Drop for TextFrame {
    fn drop(&mut self) {
        if let Some(end) = self.0 {
            TEXT.with_borrow(|text| {
                if let Some(text) = text {
                    text.set_end(end);
                }
            });
        }
    }
}
