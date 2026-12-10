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
    fn end(&self) -> usize {
        // SAFETY: the buffer starts with the four bytes that hold the end of the space in use.
        let bytes = unsafe { self.data.cast::<[u8; 4]>().read() };
        u32::from_le_bytes(bytes) as usize
    }

    fn set_end(&self, end: usize) {
        let end = u32::try_from(end).expect("the text buffer holds fewer than 2^32 bytes");
        // SAFETY: as in `end`.
        unsafe { self.data.cast::<[u8; 4]>().write(end.to_le_bytes()) };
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
        len: typed.byte_length(),
    };
    text.set_end(TEXT_START);
    TEXT.set(Some(text));
    env.add_env_cleanup_hook((), |()| TEXT.set(None))?;
    Ok(view)
}

/// Hands `bytes` to the runtime as text: the offset of a copy followed by a NUL, written at the
/// end of the space in use in the text buffer, or a new `Uint8Array` when the buffer has no room.
pub fn to_js<'e>(env: &'e Env, bytes: &[u8]) -> Result<Unknown<'e>> {
    let offset = TEXT.with_borrow(|text| {
        let text = text.as_ref()?;
        let start = text.end();
        let end = start
            .checked_add(bytes.len())
            .filter(|&end| start >= TEXT_START && end < text.len)?;
        // SAFETY: `start..=end` lies inside the buffer, whose memory the retained view keeps in
        // place.
        unsafe {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), text.data.add(start), bytes.len());
            text.data.add(end).write(0);
        }
        text.set_end(end + 1);
        u32::try_from(start).ok()
    });
    match offset {
        Some(offset) => offset.into_unknown(env),
        // SAFETY: `bytes` is a slice, so its pointer reaches `bytes.len()` readable bytes.
        None => unsafe { super::js_byte_array(env, bytes.as_ptr(), bytes.len()) },
    }
}

/// Gives back, when dropped, the space in the text buffer taken since it was opened: the
/// arguments of a callback, and whatever the callback wrote past them.
pub struct TextFrame(Option<usize>);

impl TextFrame {
    #[must_use]
    pub fn open() -> Self {
        Self(TEXT.with_borrow(|text| text.as_ref().map(TextBuffer::end)))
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
