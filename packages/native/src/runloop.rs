use std::alloc::{Layout, alloc_zeroed, dealloc, handle_alloc_error};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::os::raw::{c_int, c_uint};
use std::sync::Mutex;
use std::thread::{self, ThreadId};
use std::time::{Duration, Instant};

use glib::ffi::{
    G_IO_IN, G_IO_OUT, G_IO_PRI, G_PRIORITY_DEFAULT_IDLE, GMainContext, GPollFD,
    g_main_context_check, g_main_context_default, g_main_context_dispatch,
    g_main_context_get_poll_func, g_main_context_prepare, g_main_context_query,
    g_main_context_release,
};
use libloading::os::unix::Library;
use napi::Env;
use napi::bindgen_prelude::JsObjectValue as _;

use crate::host::{error_reporter, panic_handler};

mod node_api;
mod signal;
mod wayland;

const UV_POLL: c_int = 8;
const UV_PREPARE: c_int = 9;
const UV_TIMER: c_int = 13;

const UV_READABLE: c_int = 1;

const HANDLE_ALIGN: usize = 16;

static CONTEXT_OWNER: Mutex<Option<ThreadId>> = Mutex::new(None);

type UvVoidCb = unsafe extern "C" fn(*mut c_void);
type UvPollCb = unsafe extern "C" fn(*mut c_void, c_int, c_int);

#[derive(Clone, Copy)]
struct UvApi {
    handle_size: unsafe extern "C" fn(c_int) -> usize,
    handle_set_data: unsafe extern "C" fn(*mut c_void, *mut c_void),
    handle_get_data: unsafe extern "C" fn(*const c_void) -> *mut c_void,
    unreference: unsafe extern "C" fn(*mut c_void),
    close: unsafe extern "C" fn(*mut c_void, Option<UvVoidCb>),
    prepare_init: unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int,
    prepare_start: unsafe extern "C" fn(*mut c_void, UvVoidCb) -> c_int,
    timer_init: unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int,
    timer_start: unsafe extern "C" fn(*mut c_void, UvVoidCb, u64, u64) -> c_int,
    timer_stop: unsafe extern "C" fn(*mut c_void) -> c_int,
    poll_init: unsafe extern "C" fn(*mut c_void, *mut c_void, c_int) -> c_int,
    poll_start: unsafe extern "C" fn(*mut c_void, c_int, UvPollCb) -> c_int,
}

impl UvApi {
    fn load() -> Result<Self, libloading::Error> {
        let lib = Library::this();
        let api = unsafe {
            Self {
                handle_size: *lib.get(b"uv_handle_size")?,
                handle_set_data: *lib.get(b"uv_handle_set_data")?,
                handle_get_data: *lib.get(b"uv_handle_get_data")?,
                unreference: *lib.get(b"uv_unref")?,
                close: *lib.get(b"uv_close")?,
                prepare_init: *lib.get(b"uv_prepare_init")?,
                prepare_start: *lib.get(b"uv_prepare_start")?,
                timer_init: *lib.get(b"uv_timer_init")?,
                timer_start: *lib.get(b"uv_timer_start")?,
                timer_stop: *lib.get(b"uv_timer_stop")?,
                poll_init: *lib.get(b"uv_poll_init")?,
                poll_start: *lib.get(b"uv_poll_start")?,
            }
        };
        std::mem::forget(lib);
        Ok(api)
    }
}

thread_local! {
    static UV_API: Cell<Option<UvApi>> = const { Cell::new(None) };
    static RUNLOOP: RefCell<Option<RunloopState>> = const { RefCell::new(None) };
}

fn uv() -> UvApi {
    UV_API
        .with(Cell::get)
        .expect("uv API accessed before the runloop was installed")
}

struct HandleData {
    size: usize,
}

fn handle_layout(size: usize) -> Layout {
    Layout::from_size_align(size, HANDLE_ALIGN).expect("uv handle layout")
}

fn alloc_uv_handle(htype: c_int) -> *mut c_void {
    let size = unsafe { (uv().handle_size)(htype) };
    let layout = handle_layout(size);
    let ptr = unsafe { alloc_zeroed(layout) };
    if ptr.is_null() {
        handle_alloc_error(layout);
    }
    let ptr = ptr.cast::<c_void>();
    let data = Box::into_raw(Box::new(HandleData { size }));
    unsafe { (uv().handle_set_data)(ptr, data.cast()) };
    ptr
}

unsafe fn free_uv_handle(handle: *mut c_void) {
    let data_ptr = unsafe { (uv().handle_get_data)(handle) }.cast::<HandleData>();
    if data_ptr.is_null() {
        return;
    }
    let data = unsafe { Box::from_raw(data_ptr) };
    unsafe { dealloc(handle.cast::<u8>(), handle_layout(data.size)) };
}

unsafe extern "C" fn on_close(handle: *mut c_void) {
    unsafe { free_uv_handle(handle) };
}

fn close_uv_handle(handle: *mut c_void) {
    unsafe { (uv().close)(handle, Some(on_close)) };
}

fn glib_events_to_epoll(events: u16) -> u32 {
    let events = u32::from(events);
    let mut result = 0;
    if events & G_IO_IN != 0 {
        result |= libc::EPOLLIN as u32;
    }
    if events & G_IO_OUT != 0 {
        result |= libc::EPOLLOUT as u32;
    }
    if events & G_IO_PRI != 0 {
        result |= libc::EPOLLPRI as u32;
    }
    result
}

fn desired_epoll_events(fds: &[GPollFD]) -> HashMap<c_int, u32> {
    let mut desired = HashMap::new();
    for pfd in fds {
        *desired.entry(pfd.fd).or_insert(0) |= glib_events_to_epoll(pfd.events);
    }
    desired
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Registration {
    Modified,
    Added,
    Unwatchable,
}

/// Makes the private epoll set watch `fd`, adding it when the set has no registration for the open
/// file the number now refers to.
fn watch_descriptor(epoll: c_int, fd: c_int, events: u32) -> Registration {
    let mut event = libc::epoll_event {
        events,
        u64: u64::from(fd.unsigned_abs()),
    };
    if unsafe { libc::epoll_ctl(epoll, libc::EPOLL_CTL_MOD, fd, &raw mut event) } == 0 {
        return Registration::Modified;
    }
    if std::io::Error::last_os_error().raw_os_error() != Some(libc::ENOENT) {
        return Registration::Unwatchable;
    }
    if unsafe { libc::epoll_ctl(epoll, libc::EPOLL_CTL_ADD, fd, &raw mut event) } == 0 {
        Registration::Added
    } else {
        Registration::Unwatchable
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Wakeup {
    Now,
    In(u64),
    Idle,
}

fn wakeup_for(timeout: c_int, sources_ready: bool, has_unwatchable_fds: bool) -> Wakeup {
    if sources_ready || has_unwatchable_fds || timeout == 0 {
        Wakeup::Now
    } else if timeout < 0 {
        Wakeup::Idle
    } else {
        Wakeup::In(u64::from(timeout.unsigned_abs()))
    }
}

/// What the main context waits for once its ready sources are dispatched.
struct Sources {
    /// How many entries at the front of the descriptor buffer `GLib` polls.
    descriptors: usize,
    /// `GLib`'s poll timeout in milliseconds, negative when no source has a deadline.
    timeout: c_int,
    /// Whether a source is already ready to dispatch.
    ready: bool,
    /// The priority of the work the iteration dispatches, when no polled descriptor turned out
    /// ready: that of the most urgent source that was ready before polling.
    priority: Option<c_int>,
}

/// Runs the prepare, query and check steps of an iteration, leaving the descriptors `GLib` polls at
/// the front of `fds`. With `poll`, it polls them without waiting before the check, as a
/// non-blocking iteration does; otherwise it checks the sources without polling.
fn query_sources(ctx: *mut GMainContext, fds: &mut Vec<GPollFD>, poll: bool) -> Sources {
    let mut max_priority: c_int = 0;
    let prepared_ready = unsafe { g_main_context_prepare(ctx, &raw mut max_priority) } != 0;

    let mut timeout: c_int = -1;
    let descriptors = loop {
        let capacity = c_int::try_from(fds.len()).unwrap_or(c_int::MAX);
        let needed = unsafe {
            g_main_context_query(
                ctx,
                max_priority,
                &raw mut timeout,
                fds.as_mut_ptr(),
                capacity,
            )
        };
        let needed_len = usize::try_from(needed).unwrap_or(0);
        if needed <= capacity {
            break needed_len;
        }
        fds.resize(
            needed_len,
            GPollFD {
                fd: 0,
                events: 0,
                revents: 0,
            },
        );
    };

    for pfd in &mut fds[..descriptors] {
        pfd.revents = 0;
    }

    if poll && descriptors > 0 {
        let poll_descriptors = unsafe { g_main_context_get_poll_func(ctx) }
            .expect("a main context always has a poll function");
        unsafe {
            poll_descriptors(
                fds.as_mut_ptr(),
                c_uint::try_from(descriptors).unwrap_or(c_uint::MAX),
                0,
            )
        };
    }
    let polled_ready = fds[..descriptors].iter().any(|pfd| pfd.revents != 0);

    let check_ready = unsafe {
        g_main_context_check(
            ctx,
            max_priority,
            fds.as_mut_ptr(),
            c_int::try_from(descriptors).unwrap_or(c_int::MAX),
        )
    } != 0;

    Sources {
        descriptors,
        timeout,
        ready: prepared_ready || check_ready,
        priority: (prepared_ready && !polled_ready).then_some(max_priority),
    }
}

/// Runs one iteration of the main context without blocking, as `g_main_context_iteration` does.
/// Without `poll`, descriptors that became ready since the last iteration wait for a later one.
fn iterate(ctx: *mut GMainContext, fds: &mut Vec<GPollFD>, poll: bool) -> Sources {
    let sources = query_sources(ctx, fds, poll);
    unsafe { g_main_context_dispatch(ctx) };
    sources
}

/// How long a round keeps dispatching once it has run idle work, at `G_PRIORITY_DEFAULT_IDLE` or
/// below, or has spent its dispatch budget. `GLib` would dispatch the host's I/O, as descriptor
/// sources at default priority, before idle work, so the round returns to the host soon after such
/// work starts. The budget trades the host's latency for idle throughput: every host turn waits up
/// to this long while idle work stays ready, and idle work gets this long per turn while the host
/// is busy, also when every round spends its dispatch budget on a frame.
const IDLE_BUDGET: Duration = Duration::from_micros(250);

/// The part of a backend's state that a [`Round`] dispatches with.
struct DispatchState {
    ctx: *mut GMainContext,
    dispatch_budget: Duration,
    fds: Vec<GPollFD>,
}

impl DispatchState {
    fn new(ctx: *mut GMainContext, dispatch_budget: Duration) -> Self {
        Self {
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
        }
    }

    /// The state for one round, with the descriptor buffer, which the backend puts back afterwards.
    fn take(&mut self) -> Self {
        Self {
            fds: std::mem::take(&mut self.fds),
            ..*self
        }
    }
}

/// The iterations the runloop dispatches between two turns of the host's own work.
struct Round {
    started: Instant,
    /// When idle work's turn began: with the first iteration that ran some, or once the dispatch
    /// budget was spent.
    idle_turn_started: Option<Instant>,
}

impl Round {
    fn start() -> Self {
        Self {
            started: Instant::now(),
            idle_turn_started: None,
        }
    }

    /// Dispatches ready sources until none is left, a callback tears the runloop down, or
    /// [`IDLE_BUDGET`] has passed since the round first ran idle work or spent its dispatch budget.
    /// Work above idle priority, such as GTK's frame clock and layout, keeps the whole budget. Past
    /// it, an iteration polls no descriptors, so that a compositor that already asked for the next
    /// frame does not get it before idle work has had its turn. It also returns after an iteration
    /// that called JavaScript, with `true` while the round goes on, for a host that runs the
    /// microtasks such an iteration queues only once the dispatch returns. Node runs them when the
    /// iteration's callback scope closes, so the libuv backend calls it again at once.
    fn dispatch(&mut self, state: &mut DispatchState, installed: fn() -> bool) -> bool {
        loop {
            let calls = crate::ffi::closure::javascript_calls();
            let iteration_started = Instant::now();
            let poll = self.started.elapsed() < state.dispatch_budget;
            let sources = crate::host::node_env::run_dispatch_scope(|| {
                iterate(state.ctx, &mut state.fds, poll)
            });
            if sources
                .priority
                .is_some_and(|priority| priority >= G_PRIORITY_DEFAULT_IDLE)
            {
                self.idle_turn_started.get_or_insert(iteration_started);
            } else if self.started.elapsed() >= state.dispatch_budget {
                self.idle_turn_started.get_or_insert_with(Instant::now);
            }
            if !sources.ready
                || self
                    .idle_turn_started
                    .is_some_and(|idle_turn| idle_turn.elapsed() >= IDLE_BUDGET)
                || !installed()
            {
                return false;
            }
            if crate::ffi::closure::javascript_calls() != calls {
                return true;
            }
        }
    }
}

/// The descriptors `GLib` polls are in a private epoll set that libuv watches through one poll
/// handle. `GLib` closes and reuses descriptors whenever its sources do, so registering them with
/// libuv directly would leave stale watchers that remove or refuse Node's own handles on reused
/// numbers.
///
/// The kernel keeps a registration until every duplicate of its open file is closed, and a closed
/// number can no longer remove it. When a watched number turns out closed or reused, the whole set
/// is replaced, so a registration whose file a duplicate keeps alive cannot stay ready forever.
struct RunloopState {
    dispatch: DispatchState,
    uv_loop: *mut c_void,
    prepare: *mut c_void,
    timer: *mut c_void,
    epoll: c_int,
    poller: *mut c_void,
    watched: HashSet<c_int>,
    n_fds: usize,
}

impl RunloopState {
    fn arm_wakeups(&mut self) {
        wayland::watch_displays();
        let sources = query_sources(self.dispatch.ctx, &mut self.dispatch.fds, false);
        self.n_fds = sources.descriptors;
        let has_unwatchable_fds = self.reconcile_watched();
        self.arm_timer(wakeup_for(
            sources.timeout,
            sources.ready,
            has_unwatchable_fds,
        ));
    }

    fn reconcile_watched(&mut self) -> bool {
        let desired = desired_epoll_events(&self.dispatch.fds[..self.n_fds]);
        if self.register(&desired) {
            self.replace_epoll_set();
            self.register(&desired);
        }
        desired.keys().any(|fd| !self.watched.contains(fd))
    }

    /// Updates the set to `desired`, returning whether a watched number was closed or reused, so
    /// that its registration may have outlived it.
    fn register(&mut self, desired: &HashMap<c_int, u32>) -> bool {
        let mut orphaned = false;
        let stale: Vec<c_int> = self
            .watched
            .iter()
            .copied()
            .filter(|fd| !desired.contains_key(fd))
            .collect();
        for fd in stale {
            self.watched.remove(&fd);
            orphaned |= unsafe {
                libc::epoll_ctl(self.epoll, libc::EPOLL_CTL_DEL, fd, std::ptr::null_mut())
            } != 0;
        }

        for (&fd, &events) in desired {
            let registration = watch_descriptor(self.epoll, fd, events);
            orphaned |= registration != Registration::Modified && self.watched.contains(&fd);
            if registration == Registration::Unwatchable {
                self.watched.remove(&fd);
            } else {
                self.watched.insert(fd);
            }
        }
        orphaned
    }

    fn replace_epoll_set(&mut self) {
        let epoll = unsafe { libc::epoll_create1(libc::EPOLL_CLOEXEC) };
        if epoll < 0 {
            error_reporter::report_str(&format!(
                "Failed to replace the GLib descriptor set: {}",
                std::io::Error::last_os_error()
            ));
            return;
        }
        let poller = match start_poller(self.uv_loop, epoll) {
            Ok(poller) => poller,
            Err((call, rc)) => {
                unsafe { libc::close(epoll) };
                error_reporter::report_str(&format!(
                    "{call} failed while replacing the GLib descriptor set (uv error {rc})"
                ));
                return;
            }
        };
        close_uv_handle(self.poller);
        unsafe { libc::close(self.epoll) };
        self.epoll = epoll;
        self.poller = poller;
        self.watched.clear();
    }

    fn arm_timer(&self, wakeup: Wakeup) {
        let uv = uv();
        let rc = match wakeup {
            Wakeup::Now => unsafe { (uv.timer_start)(self.timer, on_timer, 0, 0) },
            Wakeup::In(delay) => unsafe { (uv.timer_start)(self.timer, on_timer, delay, 0) },
            Wakeup::Idle => unsafe { (uv.timer_stop)(self.timer) },
        };
        if rc != 0 {
            error_reporter::report_str(&format!(
                "libuv failed to arm the GLib wakeup timer (uv error {rc})"
            ));
        }
    }
}

unsafe extern "C" fn on_prepare(_handle: *mut c_void) {
    let Some(mut dispatch) = RUNLOOP.with_borrow_mut(|slot| Some(slot.as_mut()?.dispatch.take()))
    else {
        return;
    };

    let mut round = Round::start();
    while round.dispatch(&mut dispatch, || RUNLOOP.with_borrow(Option::is_some)) {}

    RUNLOOP.with_borrow_mut(|slot| {
        if let Some(state) = slot.as_mut() {
            state.dispatch.fds = dispatch.fds;
            state.arm_wakeups();
        }
    });
}

unsafe extern "C" fn on_timer(_handle: *mut c_void) {}

unsafe extern "C" fn on_poll(_handle: *mut c_void, _status: c_int, _events: c_int) {}

fn start_poller(uv_loop: *mut c_void, epoll: c_int) -> Result<*mut c_void, (&'static str, c_int)> {
    let uv = uv();
    let poller = alloc_uv_handle(UV_POLL);
    let rc = unsafe { (uv.poll_init)(uv_loop, poller, epoll) };
    if rc != 0 {
        unsafe { free_uv_handle(poller) };
        return Err(("uv_poll_init", rc));
    }
    let rc = unsafe { (uv.poll_start)(poller, UV_READABLE, on_poll) };
    if rc != 0 {
        close_uv_handle(poller);
        return Err(("uv_poll_start", rc));
    }
    unsafe { (uv.unreference)(poller) };
    Ok(poller)
}

fn context_owner() -> std::sync::MutexGuard<'static, Option<ThreadId>> {
    CONTEXT_OWNER
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn clear_context_owner() {
    let current = thread::current().id();
    let mut owner = context_owner();

    if owner.as_ref() == Some(&current) {
        *owner = None;
    }
}

/// The host's libuv, or `None` when the host has none to integrate with. Deno does not export the
/// symbols. Bun exports all of them, so they resolve, but its `uv_poll_*` functions are stubs that
/// abort the process, so Bun is recognized by its global instead.
fn host_libuv(env: Env) -> napi::Result<Option<UvApi>> {
    if env.get_global()?.has_named_property("Bun")? {
        return Ok(None);
    }
    Ok(UvApi::load().ok())
}

fn acquire_context() -> napi::Result<*mut GMainContext> {
    let ctx = unsafe { g_main_context_default() };

    if unsafe { glib::ffi::g_main_context_acquire(ctx) } == 0 {
        let message = if context_owner().is_some() {
            "GTKX is already running on another thread, and only the thread that started it can use it. A thread starts GTKX when it first loads GTKX code, such as @gtkx/gi, @gtkx/react or @gtkx/i18n. Load @gtkx/* on one thread and post plain data to it from the others"
        } else {
            "Failed to acquire the default GLib main context on the Node thread"
        };

        return Err(napi::Error::new(napi::Status::GenericFailure, message));
    }

    *context_owner() = Some(thread::current().id());
    crate::host::release_queue::install().map_err(|error| {
        release_context(ctx);
        napi::Error::new(
            napi::Status::GenericFailure,
            format!("Failed to read the bounds of the Node thread's stack: {error}"),
        )
    })?;
    Ok(ctx)
}

fn release_context(ctx: *mut GMainContext) {
    unsafe { g_main_context_release(ctx) };
    clear_context_owner();
}

/// Integrates `GLib`'s default main context with the event loop of the current thread: through
/// libuv where the host provides it, as Node does, and otherwise through Node-API alone.
pub fn install(env: &Env, dispatch_budget: Duration) -> napi::Result<()> {
    if RUNLOOP.with_borrow(Option::is_some) || node_api::is_installed() {
        return Ok(());
    }

    panic_handler::install();

    let Some(uv) = host_libuv(*env)? else {
        let ctx = acquire_context()?;
        node_api::install(env, ctx, dispatch_budget).inspect_err(|_| release_context(ctx))?;
        return add_teardown_hook(*env);
    };
    UV_API.with(|slot| slot.set(Some(uv)));

    let uv_loop = env.get_uv_event_loop()?.cast::<c_void>();
    let ctx = acquire_context()?;

    let epoll = unsafe { libc::epoll_create1(libc::EPOLL_CLOEXEC) };
    if epoll < 0 {
        let errno = std::io::Error::last_os_error().raw_os_error().unwrap_or(0);
        return Err(fail_install(ctx, -1, &[], "epoll_create1", errno));
    }

    let prepare = alloc_uv_handle(UV_PREPARE);
    let rc = unsafe { (uv.prepare_init)(uv_loop, prepare) };
    if rc != 0 {
        unsafe { free_uv_handle(prepare) };
        return Err(fail_install(ctx, epoll, &[], "uv_prepare_init", rc));
    }

    let timer = alloc_uv_handle(UV_TIMER);
    let rc = unsafe { (uv.timer_init)(uv_loop, timer) };
    if rc != 0 {
        unsafe { free_uv_handle(timer) };
        return Err(fail_install(ctx, epoll, &[prepare], "uv_timer_init", rc));
    }

    let poller = match start_poller(uv_loop, epoll) {
        Ok(poller) => poller,
        Err((call, rc)) => return Err(fail_install(ctx, epoll, &[prepare, timer], call, rc)),
    };

    let rc = unsafe { (uv.prepare_start)(prepare, on_prepare) };
    if rc != 0 {
        return Err(fail_install(
            ctx,
            epoll,
            &[prepare, timer, poller],
            "uv_prepare_start",
            rc,
        ));
    }

    unsafe {
        (uv.unreference)(prepare);
        (uv.unreference)(timer);
    }

    RUNLOOP.with(|slot| {
        *slot.borrow_mut() = Some(RunloopState {
            dispatch: DispatchState::new(ctx, dispatch_budget),
            uv_loop,
            prepare,
            timer,
            epoll,
            poller,
            watched: HashSet::new(),
            n_fds: 0,
        });
    });

    add_teardown_hook(*env)
}

/// `worker.terminate()` stops the isolate without ever running JavaScript again, so `quit` gets no
/// chance to tear the loop down. Node still pumps this thread's uv loop while it disposes the
/// worker, and a prepare handle that is still started would call back into an environment that is
/// already gone; the Node-API backend's helper thread would keep polling for it.
fn add_teardown_hook(env: Env) -> napi::Result<()> {
    env.add_env_cleanup_hook((), |()| {
        crate::host::release_queue::retire();
        teardown();
    })?;

    Ok(())
}

fn fail_install(
    ctx: *mut GMainContext,
    epoll: c_int,
    initialized: &[*mut c_void],
    call: &str,
    rc: c_int,
) -> napi::Error {
    for &handle in initialized {
        close_uv_handle(handle);
    }
    if epoll >= 0 {
        unsafe { libc::close(epoll) };
    }
    release_context(ctx);
    napi::Error::new(
        napi::Status::GenericFailure,
        format!("{call} failed while installing the GLib runloop (error {rc})"),
    )
}

pub fn teardown() {
    wayland::teardown();
    let ctx = RUNLOOP.with_borrow_mut(|slot| {
        let state = slot.take()?;
        close_uv_handle(state.poller);
        close_uv_handle(state.prepare);
        close_uv_handle(state.timer);
        unsafe { libc::close(state.epoll) };
        Some(state.dispatch.ctx)
    });

    if let Some(ctx) = ctx.or_else(node_api::teardown) {
        release_context(ctx);
    }
}

/// Makes the runloop look at the main context again soon, after native code that JavaScript called
/// outside a dispatch may have changed it. `GLib` wakes a waiting poll for most changes, but not for
/// a source attached on the thread that owns the context, such as an idle or a timeout. The libuv
/// backend looks again before every loop iteration and needs no request.
pub(crate) fn request_dispatch() {
    node_api::request_dispatch();
}
