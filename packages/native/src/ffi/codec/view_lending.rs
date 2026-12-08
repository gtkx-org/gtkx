use std::cell::RefCell;

use super::Codec;
use super::prelude::*;

/// How a synchronous call hands its callee the memory of typed array and `DataView` arguments.
///
/// Node-API offers no way to keep JavaScript from detaching, transferring or shrinking an
/// `ArrayBuffer`, so the callee may only hold a view's own memory while JavaScript cannot run. A
/// view of a `SharedArrayBuffer` is always lent directly: JavaScript can grow its buffer but never
/// detach or shrink it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ViewAccess {
    /// The callee reads and writes the views' own memory. A callback the callee invokes anyway does
    /// not run, and the call throws once it returns.
    Direct,
    /// The callee works on copies taken once the arguments are encoded, and what it writes into
    /// them is copied back into views that are still attached and long enough once it returns.
    Copied,
}

impl ViewAccess {
    /// Copies when the callee can run JavaScript through an argument, or when encoding an array
    /// argument, which reads its elements and so can run a getter, can follow another argument
    /// that lends a view. A call none of whose arguments can lend a view has none to decide.
    pub(crate) fn of_call(arg_codecs: &[Codec]) -> Option<Self> {
        let lenders: Vec<&Codec> = arg_codecs
            .iter()
            .filter(|codec| codec.can_lend_view())
            .collect();
        if lenders.is_empty() {
            return None;
        }
        let reads_elements_after_a_view = lenders.len() > 1
            && lenders
                .iter()
                .any(|codec| !matches!(codec, Codec::Buffer(_)));
        if reads_elements_after_a_view || arg_codecs.iter().any(Codec::reaches_javascript) {
            Some(Self::Copied)
        } else {
            Some(Self::Direct)
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stage {
    Encoding,
    Calling,
    Returned,
}

struct LentCopy {
    view: sys::napi_value,
    length: usize,
    copy: Vec<u64>,
    /// The view's memory, valid from the end of encoding until JavaScript next runs.
    source: *mut u8,
    /// What the view held when the callee started, kept before JavaScript first runs during the
    /// call. Until then the view itself still holds it.
    original: Option<Vec<u8>>,
}

struct Frame {
    access: ViewAccess,
    stage: Stage,
    lends_memory: bool,
    copies: Vec<LentCopy>,
}

thread_local! {
    static FRAMES: RefCell<Vec<Frame>> = const { RefCell::new(Vec::new()) };
}

/// The views a synchronous call lends its callee, from the encoding of its arguments to the end of
/// the call.
pub(crate) struct ViewScope {
    frame_index: usize,
}

impl ViewScope {
    pub(crate) fn open(access: ViewAccess) -> Self {
        let frame_index = FRAMES.with_borrow_mut(|frames| {
            frames.push(Frame {
                access,
                stage: Stage::Encoding,
                lends_memory: false,
                copies: Vec::new(),
            });
            frames.len() - 1
        });
        Self { frame_index }
    }

    /// Ends the encoding of the call's arguments, after which no view can be lent to it, and fills
    /// the copies from their views. Encoding a later argument can run a getter, so a view is read
    /// again here and must still be attached and as long as it was when it was lent.
    pub(crate) fn seal(&self, env: Env) -> anyhow::Result<()> {
        self.with_frame(|frame| {
            frame.stage = Stage::Calling;
            frame.copies.iter_mut().try_for_each(|copy| copy.fill(&env))
        })
    }

    /// Ends the callee's access to the views. A copy the callee changed is written back into its
    /// view, byte by byte where it differs from what the view held, so bytes JavaScript wrote during
    /// the call survive. A changed copy whose view was detached or shrunk fails the call.
    pub(crate) fn restore(&self, env: Env) -> anyhow::Result<()> {
        self.with_frame(|frame| {
            frame.stage = Stage::Returned;
            frame.lends_memory = false;
            frame
                .copies
                .iter()
                .try_for_each(|copy| copy.write_back(&env))
        })
    }

    fn with_frame<T>(&self, action: impl FnOnce(&mut Frame) -> T) -> T {
        FRAMES.with_borrow_mut(|frames| {
            action(
                frames
                    .get_mut(self.frame_index)
                    .expect("a view scope keeps its frame until it is dropped"),
            )
        })
    }
}

impl Drop for ViewScope {
    fn drop(&mut self) {
        let frame = FRAMES.with_borrow_mut(Vec::pop);
        drop(frame);
    }
}

impl LentCopy {
    fn read_view(&self, env: &Env) -> Option<value::TypedView> {
        // SAFETY: `view` was read in the handle scope of the call, which is still open.
        let value = unsafe { Unknown::from_napi_value(env.raw(), self.view) }.ok()?;
        value::TypedView::from_unknown(env, value)
            .ok()
            .flatten()
            .filter(|view| view.byte_length() >= self.length)
    }

    fn written(&self) -> &[u8] {
        // SAFETY: the copy holds at least `length` bytes.
        unsafe { std::slice::from_raw_parts(self.copy.as_ptr().cast::<u8>(), self.length) }
    }

    fn fill(&mut self, env: &Env) -> anyhow::Result<()> {
        let view = self.read_view(env).ok_or_else(|| {
            anyhow::anyhow!(
                "A typed array was detached or shrunk while the call's arguments were read"
            )
        })?;
        self.source = view.ptr().cast::<u8>();
        // SAFETY: the view is attached and holds at least `length` bytes, the copy has room for
        // them, and the two never overlap.
        unsafe {
            std::ptr::copy_nonoverlapping(
                self.source,
                self.copy.as_mut_ptr().cast::<u8>(),
                self.length,
            );
        }
        Ok(())
    }

    fn keep_original(&mut self) {
        if self.original.is_none() {
            // SAFETY: no JavaScript has run since `fill` read the view, so it is still attached and
            // holds `length` bytes at `source`.
            let source = unsafe { std::slice::from_raw_parts(self.source, self.length) };
            self.original = Some(source.to_vec());
        }
    }

    fn write_back(&self, env: &Env) -> anyhow::Result<()> {
        let written = self.written();
        let Some(original) = &self.original else {
            // SAFETY: no JavaScript ran during the call, so the view is still attached and holds
            // what the callee started from.
            let target = unsafe { std::slice::from_raw_parts_mut(self.source, self.length) };
            if target != written {
                target.copy_from_slice(written);
            }
            return Ok(());
        };
        if written == original.as_slice() {
            return Ok(());
        }
        let view = self.read_view(env).ok_or_else(|| {
            anyhow::anyhow!(
                "The callee wrote into a typed array that was detached or shrunk while the call ran"
            )
        })?;
        // SAFETY: the view is attached and holds at least `length` bytes, and no JavaScript runs
        // until this write is done.
        let target =
            unsafe { std::slice::from_raw_parts_mut(view.ptr().cast::<u8>(), self.length) };
        for ((target, &written), &original) in target.iter_mut().zip(written).zip(original) {
            if written != original {
                *target = written;
            }
        }
        Ok(())
    }
}

/// Lends a view to the call whose arguments are being encoded, as its own memory or as a copy,
/// depending on the call's [`ViewAccess`].
pub(crate) fn lend(view: &value::TypedView) -> anyhow::Result<ffi::Stash> {
    FRAMES.with_borrow_mut(|frames| {
        let frame = frames
            .last_mut()
            .filter(|frame| frame.stage == Stage::Encoding)
            .ok_or_else(|| {
                anyhow::anyhow!(
                    "A typed array or DataView can lend its memory only to an argument of a native call"
                )
            })?;
        if view.is_shared() || view.byte_length() == 0 {
            return Ok(ffi::Stash::Ptr(view.ptr()));
        }
        match frame.access {
            ViewAccess::Direct => {
                frame.lends_memory = true;
                Ok(ffi::Stash::Ptr(view.ptr()))
            }
            ViewAccess::Copied => {
                let length = view.byte_length();
                let mut copy = vec![0_u64; length.div_ceil(size_of::<u64>())];
                let ptr = copy.as_mut_ptr().cast::<c_void>();
                frame.copies.push(LentCopy {
                    view: view.value(),
                    length,
                    copy,
                    source: std::ptr::null_mut(),
                    original: None,
                });
                Ok(ffi::Stash::Ptr(ptr))
            }
        }
    })
}

/// Whether a call on this thread is lending the memory of an `ArrayBuffer` directly, so that no
/// JavaScript may run until it returns.
pub(crate) fn lends_javascript_memory() -> bool {
    FRAMES.with_borrow(|frames| frames.iter().any(|frame| frame.lends_memory))
}

/// Keeps what each view lent as a copy to a running call held, before JavaScript runs and can
/// change or detach it.
pub(crate) fn keep_lent_originals() {
    FRAMES.with_borrow_mut(|frames| {
        frames
            .iter_mut()
            .filter(|frame| frame.stage == Stage::Calling)
            .flat_map(|frame| frame.copies.iter_mut())
            .for_each(LentCopy::keep_original);
    });
}
