//! Wakes the main context for every Wayland event, also while other threads read the connection.
//!
//! libwayland reads the socket for all threads at once. Each thread claims the next read, which
//! happens once every thread that holds a claim either reads or cancels its claim. GDK holds a
//! claim only between `GLib`'s prepare and check steps, and both backends run the check before the
//! host waits. Another thread that reads the same connection, as `GStreamer`'s OpenGL thread does
//! once a video was on screen, can therefore take GDK's events off the socket while the host
//! sleeps, and nothing wakes it.
//!
//! So a thread for each display holds a claim of its own while the host sleeps. No event is read
//! without this thread, which wakes the main context after each read. It claims the next read
//! before it wakes the context, so that no event is read between the two. It dispatches nothing:
//! GDK's events stay in GDK's queue until the owning thread dispatches them.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::c_void;
use std::os::raw::c_int;
use std::ptr;
use std::sync::Arc;
use std::thread::{self, JoinHandle};

use glib::ffi::{
    GFALSE, GSList, g_main_context_default, g_main_context_wakeup, g_slist_free, gboolean, gpointer,
};
use glib::gobject_ffi::{
    GObject, g_object_weak_ref, g_object_weak_unref, g_type_check_instance_is_a,
};
use glib::translate::IntoGlib as _;
use libloading::os::unix::{Library, RTLD_NOW};

use super::signal::{Signal, readable, wait};
use crate::handle::surface::GTK_LIBRARY;
use crate::host::error_reporter;

thread_local! {
    static GDK: Cell<Option<Gdk>> = const { Cell::new(None) };
    static READERS: RefCell<HashMap<*mut GObject, Reader>> = RefCell::new(HashMap::new());
}

/// GDK's displays, and the libwayland functions of the library that GDK itself uses.
#[derive(Clone, Copy)]
struct Gdk {
    display_type: glib::Type,
    manager: *mut c_void,
    list_displays: unsafe extern "C" fn(*mut c_void) -> *mut GSList,
    get_wl_display: unsafe extern "C" fn(*mut GObject) -> *mut c_void,
    wayland: WaylandApi,
}

#[derive(Clone, Copy)]
struct WaylandApi {
    get_fd: unsafe extern "C" fn(*mut c_void) -> c_int,
    create_queue: unsafe extern "C" fn(*mut c_void) -> *mut c_void,
    destroy_queue: unsafe extern "C" fn(*mut c_void),
    prepare_read_queue: unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int,
    read_events: unsafe extern "C" fn(*mut c_void) -> c_int,
    cancel_read: unsafe extern "C" fn(*mut c_void),
}

impl Gdk {
    /// GDK once GTK is initialized, or `None` before that and where GDK has no Wayland backend.
    /// Its display manager ends the process when it is asked for earlier.
    fn load() -> Option<Self> {
        let display_type = glib::Type::from_name("GdkWaylandDisplay")?;
        // SAFETY: the type is registered, so GTK is loaded and stays loaded, and each symbol has the
        // signature its header declares.
        unsafe {
            let lib = Library::open(Some(GTK_LIBRARY), RTLD_NOW).ok()?;
            let is_initialized: unsafe extern "C" fn() -> gboolean =
                *lib.get(b"gtk_is_initialized").ok()?;
            if is_initialized() == GFALSE {
                return None;
            }
            let get_manager: unsafe extern "C" fn() -> *mut c_void =
                *lib.get(b"gdk_display_manager_get").ok()?;
            let gdk = Self {
                display_type,
                manager: get_manager(),
                list_displays: *lib.get(b"gdk_display_manager_list_displays").ok()?,
                get_wl_display: *lib.get(b"gdk_wayland_display_get_wl_display").ok()?,
                wayland: WaylandApi {
                    get_fd: *lib.get(b"wl_display_get_fd").ok()?,
                    create_queue: *lib.get(b"wl_display_create_queue").ok()?,
                    destroy_queue: *lib.get(b"wl_event_queue_destroy").ok()?,
                    prepare_read_queue: *lib.get(b"wl_display_prepare_read_queue").ok()?,
                    read_events: *lib.get(b"wl_display_read_events").ok()?,
                    cancel_read: *lib.get(b"wl_display_cancel_read").ok()?,
                },
            };
            std::mem::forget(lib);
            Some(gdk)
        }
    }

    fn get() -> Option<Self> {
        GDK.get().or_else(|| {
            GDK.set(Self::load());
            GDK.get()
        })
    }
}

/// A display's connection, which the reader thread uses until the owning thread joins it.
struct Connection {
    wayland: WaylandApi,
    display: *mut c_void,
}

// SAFETY: libwayland lets any thread read a connection into an event queue of its own, and the
// owning thread joins the reader before GDK closes the connection.
unsafe impl Send for Connection {}

impl Connection {
    /// Reads the connection in step with its other readers until `stop` is raised or the connection
    /// is lost, which GDK reports itself.
    fn read(&self, stop: &Signal) {
        let WaylandApi {
            get_fd,
            create_queue,
            destroy_queue,
            prepare_read_queue,
            read_events,
            cancel_read,
        } = self.wayland;
        // SAFETY: the connection outlives this thread. Its queue has no proxies and stays empty, so
        // every claim succeeds, and each one ends with a read or a cancellation.
        unsafe {
            let queue = create_queue(self.display);
            let mut fds = [readable(get_fd(self.display)), stop.pollfd()];
            loop {
                prepare_read_queue(self.display, queue);
                g_main_context_wakeup(g_main_context_default());
                let waited = wait(&mut fds, None);
                if let Err(error) = &waited {
                    error_reporter::report_str(&format!(
                        "Failed to wait for Wayland events: {error}"
                    ));
                }
                let [socket, stopped] = fds.map(|fd| fd.revents);
                if waited.is_err() || stopped != 0 || socket != libc::POLLIN {
                    cancel_read(self.display);
                    break;
                }
                if read_events(self.display) < 0 {
                    break;
                }
            }
            destroy_queue(queue);
            g_main_context_wakeup(g_main_context_default());
        }
    }
}

struct Reader {
    stop: Arc<Signal>,
    thread: JoinHandle<()>,
}

impl Reader {
    fn start(connection: Connection) -> std::io::Result<Self> {
        let stop = Arc::new(Signal::new()?);
        let thread = {
            let stop = Arc::clone(&stop);
            thread::Builder::new()
                .name("gtkx-wayland".to_owned())
                .spawn(move || connection.read(&stop))?
        };
        Ok(Self { stop, thread })
    }

    fn stop(self) {
        self.stop.raise();
        let _ = self.thread.join();
    }
}

/// Runs while a display is disposed, before GDK closes its connection.
unsafe extern "C" fn on_display_disposed(_data: gpointer, display: *mut GObject) {
    if let Some(reader) = READERS.with_borrow_mut(|readers| readers.remove(&display)) {
        reader.stop();
    }
}

/// Starts a reader for each open Wayland display that has none. Both backends call it before the
/// host waits.
pub(super) fn watch_displays() {
    let Some(gdk) = Gdk::get() else {
        return;
    };
    // SAFETY: the manager lives as long as the process. The list belongs to the caller, and the
    // displays in it are open.
    unsafe {
        let displays = (gdk.list_displays)(gdk.manager);
        let mut next = displays;
        while let Some(node) = next.as_ref() {
            watch_display(gdk, node.data.cast());
            next = node.next;
        }
        g_slist_free(displays);
    }
}

/// # Safety
///
/// `display` must be an open display of `gdk`.
unsafe fn watch_display(gdk: Gdk, display: *mut GObject) {
    // SAFETY: the caller passes an open display.
    let is_wayland = unsafe {
        g_type_check_instance_is_a(display.cast(), gdk.display_type.into_glib()) != GFALSE
    };
    if !is_wayland || READERS.with_borrow(|readers| readers.contains_key(&display)) {
        return;
    }
    let connection = Connection {
        wayland: gdk.wayland,
        // SAFETY: `display` is an open Wayland display.
        display: unsafe { (gdk.get_wl_display)(display) },
    };
    match Reader::start(connection) {
        Ok(reader) => {
            READERS.with_borrow_mut(|readers| readers.insert(display, reader));
            // SAFETY: `display` is live, and `teardown` removes the notification.
            unsafe { g_object_weak_ref(display, Some(on_display_disposed), ptr::null_mut()) };
        }
        Err(error) => error_reporter::report_str(&format!(
            "Failed to start the thread that waits for Wayland events: {error}"
        )),
    }
}

/// Stops every reader.
pub(super) fn teardown() {
    for (display, reader) in READERS.take() {
        // SAFETY: a display with a reader has not been disposed and still has the notification.
        unsafe { g_object_weak_unref(display, Some(on_display_disposed), ptr::null_mut()) };
        reader.stop();
    }
}
