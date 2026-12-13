//! Drives the main context on hosts without libuv, such as Bun and Deno, with Node-API alone.
//!
//! A helper thread waits on the descriptors and deadline `GLib` reports and wakes the owning thread
//! through an unreferenced threadsafe function, which wakes a host blocked in its poll but does not
//! keep it alive. The wake dispatches a round at once and schedules the next one with
//! `setImmediate`, and that round tells the helper what to wait for next, or to wake the owning
//! thread again at once when a source is still ready. An immediate queued at the wake would run
//! behind the one a busy app already queued for its next turn, so `GLib` would get a round only
//! every other turn. Hosts run threadsafe function calls that arrive while one runs within the same
//! turn, so until the scheduled round runs, wakes are dropped and rounds leave the helper idle: the
//! host's timers and I/O get a turn between the rounds the helper starts, as with libuv's zero
//! timer. A round dispatches as the libuv backend's prepare callback does. It runs inside a task,
//! and these hosts run microtasks only between tasks, so after an iteration that called JavaScript
//! the round queues a microtask that queues a `process.nextTick` callback to continue it. Hosts run
//! that callback once their microtask queue is empty and before their next task, so the microtasks
//! the iteration queued run before the next iteration, as on the libuv backend, and the host's
//! other tasks still wait for the round to end. The helper only waits: `GLib` never runs there, so
//! every dispatch stays on the owning thread.
//!
//! The helper waits on a fresh copy of the descriptors after every dispatch and never registers
//! them anywhere, so a descriptor `GLib` closes or reuses in the meantime can at most wake the
//! owning thread once more. `GLib` itself signals its wakeup descriptor, which the helper also
//! watches, when another thread attaches a source or when a source's descriptors or ready time
//! change; [`request_dispatch`] covers sources the owning thread attaches outside a dispatch.

use std::cell::{Cell, RefCell};
use std::ffi::{CStr, c_void};
use std::os::fd::{AsRawFd as _, FromRawFd as _, OwnedFd};
use std::os::raw::c_int;
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use glib::ffi::{GMainContext, GPollFD};
use napi::{Env, JsValue as _, check_status, sys};

use super::{Round, Wakeup, query_sources, wakeup_for};
use crate::host::error_reporter;

thread_local! {
    static RUNLOOP: RefCell<Option<Runloop>> = const { RefCell::new(None) };
    /// Whether the helper waits on `GLib`'s descriptors with no dispatch requested or running, so
    /// that a change from JavaScript needs a wakeup of its own.
    static WAITING: Cell<bool> = const { Cell::new(false) };
    static ROUND_SCHEDULED: Cell<bool> = const { Cell::new(false) };
    /// The round that waits for the microtasks its last iteration queued.
    static PAUSED_ROUND: Cell<Option<Round>> = const { Cell::new(None) };
}

enum Watch {
    Poll {
        fds: Vec<libc::pollfd>,
        deadline: Option<Instant>,
    },
    Stop,
}

/// The latest instruction for the helper, and the eventfd that interrupts its wait for it.
struct Mailbox {
    next: Mutex<Option<Watch>>,
    signal: OwnedFd,
}

impl Mailbox {
    fn post(&self, watch: Watch) {
        *self.next.lock().unwrap_or_else(PoisonError::into_inner) = Some(watch);
        let increment: u64 = 1;
        // SAFETY: an eventfd write takes exactly the eight bytes of a live `u64`.
        unsafe {
            libc::write(
                self.signal.as_raw_fd(),
                (&raw const increment).cast(),
                size_of::<u64>(),
            )
        };
    }

    fn wake_now(&self) {
        self.post(Watch::Poll {
            fds: Vec::new(),
            deadline: Some(Instant::now()),
        });
    }

    fn take(&self) -> Option<Watch> {
        let mut counter: u64 = 0;
        // SAFETY: an eventfd read fills exactly the eight bytes of a live `u64`.
        unsafe {
            libc::read(
                self.signal.as_raw_fd(),
                (&raw mut counter).cast(),
                size_of::<u64>(),
            )
        };
        self.next
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
    }
}

struct Wake(sys::napi_threadsafe_function);

// SAFETY: Node-API lets any thread call a threadsafe function until it is released, and the owning
// thread joins the helper before releasing it.
unsafe impl Send for Wake {}

impl Wake {
    fn call(&self) {
        // SAFETY: the function stays valid until the owning thread releases it after joining the
        // helper, the only thread that calls it.
        unsafe {
            sys::napi_call_threadsafe_function(
                self.0,
                std::ptr::null_mut(),
                sys::ThreadsafeFunctionCallMode::nonblocking,
            )
        };
    }
}

struct Runloop {
    ctx: *mut GMainContext,
    dispatch_budget: Duration,
    fds: Vec<GPollFD>,
    mailbox: Arc<Mailbox>,
    helper: JoinHandle<()>,
    wake: sys::napi_threadsafe_function,
}

impl Runloop {
    fn arm(&mut self) {
        let sources = query_sources(self.ctx, &mut self.fds, false);
        let wakeup = wakeup_for(sources.timeout, sources.ready, false);
        WAITING.set(wakeup != Wakeup::Now);
        let deadline = match wakeup {
            Wakeup::Now => return self.mailbox.wake_now(),
            Wakeup::In(delay) => Some(Instant::now() + Duration::from_millis(delay)),
            Wakeup::Idle => None,
        };
        let fds = self.fds[..sources.descriptors]
            .iter()
            .map(|pfd| libc::pollfd {
                fd: pfd.fd,
                events: pfd.events.cast_signed(),
                revents: 0,
            })
            .collect();
        self.mailbox.post(Watch::Poll { fds, deadline });
    }
}

/// Waits until a descriptor is ready or the deadline passes.
fn wait(fds: &mut [libc::pollfd], deadline: Option<Instant>) -> std::io::Result<()> {
    loop {
        let timeout = deadline.map_or(-1, |deadline| {
            let remaining = deadline.saturating_duration_since(Instant::now());
            c_int::try_from(remaining.as_micros().div_ceil(1_000)).unwrap_or(c_int::MAX)
        });
        // SAFETY: `fds` is an exclusively borrowed array of `fds.len()` entries.
        let ready = unsafe { libc::poll(fds.as_mut_ptr(), fds.len() as libc::nfds_t, timeout) };
        if ready >= 0 {
            return Ok(());
        }
        let error = std::io::Error::last_os_error();
        if error.kind() != std::io::ErrorKind::Interrupted {
            return Err(error);
        }
    }
}

/// The helper thread: waits for whatever the owning thread last posted, wakes it once that is
/// ready, and then waits only for the next post.
fn wait_for_glib(mailbox: &Mailbox, wake: &Wake) {
    let mut fds = vec![libc::pollfd {
        fd: mailbox.signal.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    }];
    let mut deadline = None;
    loop {
        if let Err(error) = wait(&mut fds, deadline) {
            error_reporter::report_str(&format!("Failed to wait for GLib's descriptors: {error}"));
            wake.call();
            return;
        }
        if fds[0].revents != 0 {
            match mailbox.take() {
                Some(Watch::Stop) => return,
                Some(Watch::Poll {
                    fds: watched,
                    deadline: next,
                }) => {
                    fds.truncate(1);
                    fds.extend(watched);
                    deadline = next;
                }
                None => {}
            }
            continue;
        }
        wake.call();
        fds.truncate(1);
        deadline = None;
    }
}

/// Dispatches a round at once and schedules the next one, unless a round is scheduled already.
unsafe extern "C" fn on_wake(
    env: sys::napi_env,
    _callback: sys::napi_value,
    _context: *mut c_void,
    _data: *mut c_void,
) {
    if !env.is_null() && !ROUND_SCHEDULED.get() {
        schedule_round(env);
        WAITING.set(false);
        dispatch_round(env, Round::start());
    }
}

type NativeCallback =
    unsafe extern "C" fn(sys::napi_env, sys::napi_callback_info) -> sys::napi_value;

/// Calls the function at `path` from the global object, such as `process.nextTick`, with a new
/// native function as its only argument.
fn call_global(env: sys::napi_env, path: &[&CStr], callback: NativeCallback) -> napi::Result<()> {
    let mut receiver = std::ptr::null_mut();
    let mut function = std::ptr::null_mut();
    let mut argument = std::ptr::null_mut();
    let mut result = std::ptr::null_mut();
    // SAFETY: `env` is this thread's environment and every value comes from it, within the handle
    // scope of the host callback that calls this.
    unsafe {
        check_status!(sys::napi_get_global(env, &raw mut function))?;
        for name in path {
            receiver = function;
            check_status!(sys::napi_get_named_property(
                env,
                receiver,
                name.as_ptr(),
                &raw mut function,
            ))?;
        }
        check_status!(sys::napi_create_function(
            env,
            c"gtkxDispatch".as_ptr(),
            napi::bindgen_prelude::NAPI_AUTO_LENGTH,
            Some(callback),
            std::ptr::null_mut(),
            &raw mut argument,
        ))?;
        check_status!(sys::napi_call_function(
            env,
            receiver,
            function,
            1,
            &raw const argument,
            &raw mut result,
        ))
    }
}

/// Runs the next dispatch round from a `setImmediate`.
fn schedule_round(env: sys::napi_env) {
    ROUND_SCHEDULED.set(true);
    if let Err(error) = call_global(env, &[c"setImmediate"], on_round) {
        ROUND_SCHEDULED.set(false);
        error_reporter::report_str(&format!("Failed to schedule a GLib dispatch: {error}"));
    }
}

unsafe extern "C" fn on_round(
    env: sys::napi_env,
    _info: sys::napi_callback_info,
) -> sys::napi_value {
    ROUND_SCHEDULED.set(false);
    WAITING.set(false);
    dispatch_round(env, Round::start());
    std::ptr::null_mut()
}

/// Runs once the microtasks queued before it have run, and queues [`on_resume`] as a
/// `process.nextTick` callback, which runs once the rest have too, before the host's next task.
unsafe extern "C" fn on_microtasks(
    env: sys::napi_env,
    _info: sys::napi_callback_info,
) -> sys::napi_value {
    continue_round(env, &[c"process", c"nextTick"], on_resume);
    std::ptr::null_mut()
}

unsafe extern "C" fn on_resume(
    env: sys::napi_env,
    _info: sys::napi_callback_info,
) -> sys::napi_value {
    if let Some(round) = PAUSED_ROUND.take() {
        dispatch_round(env, round);
    }
    std::ptr::null_mut()
}

/// Dispatches as the libuv backend's prepare callback does. After an iteration that called
/// JavaScript, the round waits for the microtasks and `process.nextTick` callbacks that iteration
/// queued, which Node runs after each iteration, and goes on before the host's next task.
fn dispatch_round(env: sys::napi_env, mut round: Round) {
    let Some((ctx, dispatch_budget, mut fds)) = RUNLOOP.with_borrow_mut(|slot| {
        slot.as_mut().map(|state| {
            (
                state.ctx,
                state.dispatch_budget,
                std::mem::take(&mut state.fds),
            )
        })
    }) else {
        return;
    };

    let paused = round.dispatch(ctx, &mut fds, dispatch_budget, is_installed);

    RUNLOOP.with_borrow_mut(|slot| {
        if let Some(state) = slot.as_mut() {
            state.fds = fds;
        }
    });
    if paused {
        PAUSED_ROUND.set(Some(round));
        continue_round(env, &[c"queueMicrotask"], on_microtasks);
    } else {
        end_round();
    }
}

/// Passes `callback` to the function at `path` to continue the paused round, or ends the round when
/// the call fails.
fn continue_round(env: sys::napi_env, path: &[&CStr], callback: NativeCallback) {
    if let Err(error) = call_global(env, path, callback) {
        error_reporter::report_str(&format!("Failed to continue a GLib dispatch: {error}"));
        end_round();
    }
}

/// Tells the helper what to wait for next, unless a scheduled round will.
fn end_round() {
    PAUSED_ROUND.set(None);
    if ROUND_SCHEDULED.get() {
        return;
    }
    RUNLOOP.with_borrow_mut(|slot| {
        if let Some(state) = slot.as_mut() {
            state.arm();
        }
    });
}

fn create_signal() -> napi::Result<OwnedFd> {
    // SAFETY: `eventfd` only allocates a descriptor.
    let fd = unsafe { libc::eventfd(0, libc::EFD_CLOEXEC | libc::EFD_NONBLOCK) };
    if fd < 0 {
        return Err(napi::Error::new(
            napi::Status::GenericFailure,
            format!(
                "Failed to create the GLib runloop's eventfd: {}",
                std::io::Error::last_os_error()
            ),
        ));
    }
    // SAFETY: `fd` is a descriptor that was just created and that nothing else owns.
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

/// A threadsafe function that dispatches on this thread and that does not keep the process alive.
fn create_wake(env: &Env) -> napi::Result<sys::napi_threadsafe_function> {
    let name = env.create_string("gtkx:runloop")?;
    let mut wake = std::ptr::null_mut();
    // SAFETY: `env` is the current thread's environment and `name` a string value in it; Node-API
    // accepts a missing function and resource when `on_wake` handles the calls.
    check_status!(
        unsafe {
            sys::napi_create_threadsafe_function(
                env.raw(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                name.raw(),
                0,
                1,
                std::ptr::null_mut(),
                None,
                std::ptr::null_mut(),
                Some(on_wake),
                &raw mut wake,
            )
        },
        "Failed to create the GLib runloop's threadsafe function"
    )?;
    // SAFETY: `wake` was just created in `env`, on this thread.
    let unreferenced = check_status!(
        unsafe { sys::napi_unref_threadsafe_function(env.raw(), wake) },
        "Failed to unreference the GLib runloop's threadsafe function"
    );
    if let Err(error) = unreferenced {
        release(wake);
        return Err(error);
    }
    Ok(wake)
}

fn release(wake: sys::napi_threadsafe_function) {
    // SAFETY: no other thread calls `wake` any more, and it is released once.
    unsafe {
        sys::napi_release_threadsafe_function(wake, sys::ThreadsafeFunctionReleaseMode::abort)
    };
}

pub(super) fn install(
    env: &Env,
    ctx: *mut GMainContext,
    dispatch_budget: Duration,
) -> napi::Result<()> {
    let mailbox = Arc::new(Mailbox {
        next: Mutex::new(None),
        signal: create_signal()?,
    });
    let wake = create_wake(env)?;
    let helper = {
        let mailbox = Arc::clone(&mailbox);
        let helper_wake = Wake(wake);
        thread::Builder::new()
            .name("gtkx-glib-poll".to_owned())
            .spawn(move || wait_for_glib(&mailbox, &helper_wake))
    };
    let helper = match helper {
        Ok(helper) => helper,
        Err(error) => {
            release(wake);
            return Err(napi::Error::new(
                napi::Status::GenericFailure,
                format!("Failed to start the GLib runloop's helper thread: {error}"),
            ));
        }
    };

    mailbox.wake_now();
    RUNLOOP.set(Some(Runloop {
        ctx,
        dispatch_budget,
        fds: vec![
            GPollFD {
                fd: 0,
                events: 0,
                revents: 0,
            };
            8
        ],
        mailbox,
        helper,
        wake,
    }));
    Ok(())
}

pub(super) fn is_installed() -> bool {
    RUNLOOP.with_borrow(Option::is_some)
}

pub(super) fn request_dispatch() {
    if WAITING.replace(false) {
        RUNLOOP.with_borrow(|slot| {
            if let Some(state) = slot {
                state.mailbox.wake_now();
            }
        });
    }
}

/// Stops the helper and releases the threadsafe function, returning the context to release.
pub(super) fn teardown() -> Option<*mut GMainContext> {
    WAITING.set(false);
    let state = RUNLOOP.take()?;
    state.mailbox.post(Watch::Stop);
    let _ = state.helper.join();
    release(state.wake);
    Some(state.ctx)
}
