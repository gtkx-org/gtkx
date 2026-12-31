use std::cell::RefCell;
use std::collections::VecDeque;
use std::io;
use std::mem::MaybeUninit;
use std::ops::Range;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, ThreadId};
use std::time::{Duration, Instant};

use super::panic_handler::guard_ffi_boundary;

type Work = Box<dyn FnOnce()>;
type RemoteWork = Box<dyn FnOnce() + Send>;

/// The bit of [`Owner::activity`] set while the owning thread runs native code.
const IN_NATIVE: u64 = 1;

/// How long one turn of the main loop runs queued work before it leaves the rest to a later turn, so
/// that frames and input go on while a large batch is released. The turn after one that left work
/// may run half as long as the rest of the program ran in between, so that work queued faster than
/// one budget a turn can release does not pile up. A single piece of work, such as the release of a
/// window with many children, is never split.
const CLEANUP_BUDGET: Duration = Duration::from_millis(1);

#[derive(Default)]
struct LocalQueue {
    retiring: bool,
    draining: bool,
    source: Option<glib::Source>,
    /// Work queued before `source` was attached, which `source` runs.
    pending: VecDeque<Work>,
    /// Work queued since `source` was attached, which the source attached after it runs.
    later: VecDeque<Work>,
    /// When the last turn left work for a later one.
    yielded_at: Option<Instant>,
    owner: Option<Arc<Owner>>,
}

#[derive(Default)]
struct RemoteQueue {
    closed: bool,
    source: Option<glib::Source>,
    pending: VecDeque<RemoteWork>,
}

pub(crate) struct Owner {
    thread: ThreadId,
    /// The addresses of the owning thread's stack.
    stack: Range<usize>,
    queue: Mutex<RemoteQueue>,
    /// Changes whenever the owning thread enters or leaves native code that JavaScript or the
    /// main loop called, with [`IN_NATIVE`] set while it is inside. Only the owning thread writes
    /// it.
    activity: AtomicU64,
    /// The activity a waiting thread first saw and when, so every waiting thread measures one
    /// native call from the same start.
    observed: Mutex<Option<(u64, Instant)>>,
}

/// Restores the activity the owning thread had before [`mark_activity`].
pub(crate) struct ActivityScope {
    was_native: Option<bool>,
}

impl Drop for ActivityScope {
    fn drop(&mut self) {
        if let Some(was_native) = self.was_native {
            record_activity(was_native);
        }
    }
}

fn record_activity(in_native: bool) -> Option<bool> {
    LOCAL
        .try_with(|queue| {
            let queue = queue.borrow();
            let owner = queue.owner.as_ref()?;
            let previous = owner.activity.load(Ordering::Relaxed);
            let next = ((previous >> 1) + 1) << 1 | u64::from(in_native);
            owner.activity.store(next, Ordering::Relaxed);
            Some(previous & IN_NATIVE != 0)
        })
        .ok()
        .flatten()
}

/// Marks the owning thread as running native code that can block, or JavaScript, until the
/// returned scope drops. Threads waiting for the owning thread read it to tell a thread stuck in
/// one native call from a busy or idle one.
pub(crate) fn mark_activity(in_native: bool) -> ActivityScope {
    ActivityScope {
        was_native: record_activity(in_native),
    }
}

static CURRENT_OWNER: Mutex<Option<Arc<Owner>>> = Mutex::new(None);

thread_local! {
    static LOCAL: RefCell<LocalQueue> = RefCell::new(LocalQueue::default());
}

impl Owner {
    pub(crate) fn is_current_thread(&self) -> bool {
        self.thread == thread::current().id()
    }

    /// Whether the owning thread, which must be the current one, runs on its own stack and not on
    /// one a library switched to, as for a fiber. JavaScript runs only on the thread's own stack:
    /// V8 ends the process when it is entered on another one.
    pub(crate) fn is_on_own_stack(&self) -> bool {
        self.stack.contains(&psm::stack_pointer().addr())
    }

    /// Whether the owning thread has stayed inside one native call for at least `limit`, counted
    /// from when a waiting thread first saw it there.
    pub(crate) fn has_stalled(&self, limit: Duration) -> bool {
        let activity = self.activity.load(Ordering::Relaxed);
        let now = Instant::now();
        let mut observed = self
            .observed
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        match *observed {
            Some((seen, since)) if seen == activity => {
                activity & IN_NATIVE != 0 && now.duration_since(since) >= limit
            }
            _ => {
                *observed = Some((activity, now));
                false
            }
        }
    }

    /// Queues `work` to run on the owning thread from its main context, returning `false` without
    /// queueing it once the owner has retired.
    pub(crate) fn invoke(
        self: &Arc<Self>,
        context: &'static str,
        work: impl FnOnce() + Send + 'static,
    ) -> bool {
        let mut queue = self
            .queue
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if queue.closed {
            return false;
        }
        queue.pending.push_back(Box::new(move || {
            guard_ffi_boundary(context, work);
        }));
        if queue
            .source
            .as_ref()
            .is_some_and(|source| !source.is_destroyed())
        {
            return true;
        }
        let owner = Arc::downgrade(self);
        let source = glib::idle_source_new(Some(context), glib::Priority::DEFAULT, move || {
            if let Some(owner) = owner.upgrade()
                && owner.is_current_thread()
            {
                owner.dispatch();
            }
            glib::ControlFlow::Break
        });
        source.attach(Some(&glib::MainContext::default()));
        queue.source = Some(source);
        true
    }

    /// Runs the work queued so far, on the owning thread.
    pub(crate) fn dispatch(&self) {
        let pending = {
            let mut queue = self
                .queue
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            queue.source.take();
            std::mem::take(&mut queue.pending)
        };
        for work in pending {
            work();
        }
    }

    fn retire(&self) {
        let (source, pending) = {
            let mut queue = self
                .queue
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            queue.closed = true;
            (queue.source.take(), std::mem::take(&mut queue.pending))
        };
        if let Some(source) = source {
            source.destroy();
        }
        for work in pending {
            defer(work);
        }
    }
}

/// The addresses of the current thread's stack, which the kernel may still have to map.
fn current_thread_stack() -> io::Result<Range<usize>> {
    let check = |status| match status {
        0 => Ok(()),
        errno => Err(io::Error::from_raw_os_error(errno)),
    };
    let mut attributes = MaybeUninit::<libc::pthread_attr_t>::uninit();
    let mut start = std::ptr::null_mut();
    let mut size = 0;
    // SAFETY: `pthread_getattr_np` initializes the attributes when it succeeds, and they are read
    // and destroyed only then.
    unsafe {
        check(libc::pthread_getattr_np(
            libc::pthread_self(),
            attributes.as_mut_ptr(),
        ))?;
        let status =
            libc::pthread_attr_getstack(attributes.as_ptr(), &raw mut start, &raw mut size);
        libc::pthread_attr_destroy(attributes.as_mut_ptr());
        check(status)?;
    }

    Ok(start.addr()..start.addr() + size)
}

pub(crate) fn install() -> io::Result<()> {
    let stack = current_thread_stack()?;
    let owner = LOCAL.with_borrow_mut(|queue| {
        if queue.retiring {
            *queue = LocalQueue::default();
        }
        Arc::clone(queue.owner.get_or_insert_with(|| {
            Arc::new(Owner {
                thread: thread::current().id(),
                stack,
                queue: Mutex::new(RemoteQueue::default()),
                activity: AtomicU64::new(0),
                observed: Mutex::new(None),
            })
        }))
    });
    *CURRENT_OWNER
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(owner);

    Ok(())
}

pub(crate) fn owner() -> Arc<Owner> {
    LOCAL.with_borrow(|queue| {
        Arc::clone(
            queue
                .owner
                .as_ref()
                .expect("native cleanup owner is installed"),
        )
    })
}

/// Whether the current thread owns the JavaScript environment and runs on its own stack, as
/// [`Owner::is_on_own_stack`] describes.
pub(crate) fn is_on_own_stack() -> bool {
    LOCAL.with_borrow(|queue| {
        queue
            .owner
            .as_ref()
            .is_some_and(|owner| owner.is_on_own_stack())
    })
}

pub(crate) fn is_retiring() -> bool {
    LOCAL
        .try_with(|queue| queue.borrow().retiring)
        .unwrap_or(true)
}

pub(crate) fn invoke_current(context: &'static str, work: impl FnOnce() + Send + 'static) {
    let owner = CURRENT_OWNER
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    if let Some(owner) = owner {
        owner.invoke(context, work);
    }
}

/// Queues `work` for this thread's main loop. It runs from an idle source at default idle priority
/// attached after it was queued, so the idle callbacks already pending then, such as those a library
/// scheduled for an object being released, run before it, and it takes turns with idle callbacks
/// that stay ready. Work runs in the order it was queued, as much of it in one turn of the main loop
/// as [`CLEANUP_BUDGET`] allows.
pub(crate) fn defer(work: impl FnOnce() + 'static) {
    let (retiring, needs_source) = LOCAL.with_borrow_mut(|queue| {
        let attached = queue
            .source
            .as_ref()
            .is_some_and(|source| !source.is_destroyed());
        if attached || queue.draining {
            queue.later.push_back(Box::new(work));
        } else {
            queue.pending.push_back(Box::new(work));
        }
        (queue.retiring, !attached && !queue.draining)
    });
    if retiring {
        drain();
        return;
    }
    if needs_source {
        attach_source();
    }
}

fn attach_source() {
    let owner = owner();
    let source = glib::idle_source_new(
        Some("native cleanup"),
        glib::Priority::DEFAULT_IDLE,
        move || {
            if owner.is_current_thread() {
                run_attached();
            }
            glib::ControlFlow::Break
        },
    );
    source.attach(Some(&glib::MainContext::default()));
    LOCAL.with_borrow_mut(|queue| queue.source = Some(source));
    crate::runloop::request_dispatch();
}

/// Runs the work queued before the source that calls it was attached until the turn's budget is
/// spent, then attaches a source for the rest and the work queued since.
fn run_attached() {
    let due = LOCAL.with_borrow_mut(|queue| {
        queue.source.take();
        if std::mem::replace(&mut queue.draining, true) {
            None
        } else {
            let budget = queue
                .yielded_at
                .take()
                .map_or(CLEANUP_BUDGET, |yielded_at| {
                    (yielded_at.elapsed() / 2).max(CLEANUP_BUDGET)
                });
            Some((std::mem::take(&mut queue.pending), budget))
        }
    });
    let Some((mut due, budget)) = due else {
        return;
    };
    let started = Instant::now();
    while let Some(work) = due.pop_front() {
        guard_ffi_boundary("native cleanup", work);
        if started.elapsed() >= budget {
            break;
        }
    }
    let unfinished = LOCAL.with_borrow_mut(|queue| {
        queue.draining = false;
        queue.yielded_at = (!due.is_empty()).then(Instant::now);
        due.append(&mut queue.later);
        queue.pending = due;
        !queue.pending.is_empty()
    });
    if unfinished {
        attach_source();
    }
}

/// Runs the cleanup already queued on this thread now instead of on the next idle iteration, so it
/// can still call into JavaScript. Does nothing once the queue is retiring.
pub(crate) fn flush() {
    if !is_retiring() {
        drain();
    }
}

fn drain() {
    if LOCAL.with_borrow_mut(|queue| std::mem::replace(&mut queue.draining, true)) {
        return;
    }
    loop {
        let work = LOCAL.with_borrow_mut(|queue| {
            queue
                .pending
                .pop_front()
                .or_else(|| queue.later.pop_front())
        });
        let Some(work) = work else {
            break;
        };
        guard_ffi_boundary("native cleanup", work);
    }
    LOCAL.with_borrow_mut(|queue| queue.draining = false);
}

pub(crate) fn retire() {
    let Some((source, owner)) = LOCAL.with_borrow_mut(|queue| {
        if queue.retiring {
            return None;
        }
        queue.retiring = true;
        queue.draining = true;
        Some((queue.source.take(), queue.owner.clone()))
    }) else {
        return;
    };
    if let Some(source) = source {
        source.destroy();
    }
    if let Some(owner) = owner {
        let mut current = CURRENT_OWNER
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if current
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, &owner))
        {
            current.take();
        }
        drop(current);
        owner.retire();
    }
    crate::ffi::closure::retire_callbacks();
    crate::api::log_writer::retire();
    LOCAL.with_borrow_mut(|queue| queue.draining = false);
    drain();
}
