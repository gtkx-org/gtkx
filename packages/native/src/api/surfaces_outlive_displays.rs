use std::ffi::c_void;
use std::sync::OnceLock;

use glib::ffi::GType;
use glib::gobject_ffi::{GObject, GObjectClass, g_type_class_peek_parent, g_type_class_ref};
use napi_derive::napi;

use crate::ffi::library_cache::LibraryHandle;
use crate::handle::surface::GTK_LIBRARY;

type DisposeFn = unsafe extern "C" fn(*mut GObject);

static DISPOSAL: OnceLock<Disposal> = OnceLock::new();

/// How GDK disposes of a Wayland surface and of any surface, and how to reach the connection of its
/// display, which is null once the display has closed.
struct Disposal {
    get_display: unsafe extern "C" fn(*mut GObject) -> *mut c_void,
    get_connection: unsafe extern "C" fn(*mut c_void) -> *mut c_void,
    dispose: DisposeFn,
    dispose_base: DisposeFn,
}

unsafe extern "C" fn dispose_surface(surface: *mut GObject) {
    let Some(disposal) = DISPOSAL.get() else {
        return;
    };
    // SAFETY: GObject passes the live surface it disposes, which references its display until it is
    // finalized.
    unsafe {
        let display = (disposal.get_display)(surface);
        if (disposal.get_connection)(display).is_null() {
            (disposal.dispose_base)(surface);
        } else {
            (disposal.dispose)(surface);
        }
    }
}

/// Changes the class of GDK's Wayland surfaces, which every kind of Wayland surface copies, or
/// returns `None` where GDK has no Wayland backend.
fn replace_dispose() -> Option<()> {
    let library = LibraryHandle::open(GTK_LIBRARY, false).ok()?;
    // SAFETY: each symbol has the signature its header declares. The class of a `GObject` type
    // starts with a `GObjectClass`, and the reference taken here keeps it.
    unsafe {
        let get_type: unsafe extern "C" fn() -> GType = library
            .resolve_symbol("gdk_wayland_surface_get_type", true)
            .ok()??;
        let get_display = library
            .resolve_symbol("gdk_surface_get_display", true)
            .ok()??;
        let get_connection = library
            .resolve_symbol("gdk_wayland_display_get_wl_display", true)
            .ok()??;
        let class = g_type_class_ref(get_type()).cast::<GObjectClass>();
        let base = g_type_class_peek_parent(class.cast()).cast::<GObjectClass>();
        let disposal = Disposal {
            get_display,
            get_connection,
            dispose: (*class).dispose?,
            dispose_base: (*base).dispose?,
        };
        if DISPOSAL.set(disposal).is_ok() {
            (*class).dispose = Some(dispose_surface);
        }
    }

    Some(())
}

/// Lets a Wayland surface be disposed after its display has closed: the surface leaves out its
/// event queue, which needs the connection of its display. Call it before the first surface is
/// created.
#[napi(catch_unwind)]
pub fn let_surfaces_outlive_displays() {
    replace_dispose();
}
