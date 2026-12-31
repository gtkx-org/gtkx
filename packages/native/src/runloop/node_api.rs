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
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use glib::ffi::GMainContext;
use napi::{Env, JsValue as _, check_status, sys};

use super::signal::{Signal, wait};
use super::{DispatchState, Round, Wakeup, query_sources, wakeup_for, wayland};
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

/// The latest instruction for the helper, and the signal that interrupts its wait for it.
struct Mailbox {
    next: Mutex<Option<Watch>>,
    signal: Signal,
}

impl Mailbox {
    fn post(&self, watch: Watch) {
        *self.next.lock().unwrap_or_else(PoisonError::into_inner) = Some(watch);
        self.signal.raise();
    }

    fn wake_now(&self) {
        self.post(Watch::Poll {
            fds: Vec::new(),
            deadline: Some(Instant::now()),
        });
    }

    fn take(&self) -> Option<Watch> {
        self.signal.clear();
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
    dispatch: DispatchState,
    mailbox: Arc<Mailbox>,
    helper: JoinHandle<()>,
    wake: sys::napi_threadsafe_function,
}

impl Runloop {
    fn arm(&mut self) {
        wayland::watch_displays();
        let sources = query_sources(self.dispatch.ctx, &mut self.dispatch.fds, false);
        let wakeup = wakeup_for(sources.timeout, sources.ready, false);
        WAITING.set(wakeup != Wakeup::Now);
        let deadline = match wakeup {
            Wakeup::Now => return self.mailbox.wake_now(),
            Wakeup::In(delay) => Some(Instant::now() + Duration::from_millis(delay)),
            Wakeup::Idle => None,
        };
        let fds = self.dispatch.fds[..sources.descriptors]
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

/// The helper thread: waits for whatever the owning thread last posted, wakes it once that is
/// ready, and then waits only for the next post.
fn wait_for_glib(mailbox: &Mailbox, wake: &Wake) {
    let mut fds = vec![mailbox.signal.pollfd()];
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
    let Some(mut dispatch) = RUNLOOP.with_borrow_mut(|slot| Some(slot.as_mut()?.dispatch.take()))
    else {
        return;
    };

    let paused = round.dispatch(&mut dispatch, is_installed);

    RUNLOOP.with_borrow_mut(|slot| {
        if let Some(state) = slot.as_mut() {
            state.dispatch.fds = dispatch.fds;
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
    let signal = Signal::new().map_err(|error| {
        napi::Error::new(
            napi::Status::GenericFailure,
            format!("Failed to create the GLib runloop's eventfd: {error}"),
        )
    })?;
    let mailbox = Arc::new(Mailbox {
        next: Mutex::new(None),
        signal,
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
        dispatch: DispatchState::new(ctx, dispatch_budget),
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
    Some(state.dispatch.ctx)
}
