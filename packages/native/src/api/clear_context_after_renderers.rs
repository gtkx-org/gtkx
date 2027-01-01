use std::sync::OnceLock;

use glib::ffi::GType;
use glib::gobject_ffi::{GObject, GObjectClass, g_type_class_ref};
use napi_derive::napi;

use crate::ffi::library_cache::LibraryHandle;
use crate::handle::surface::GTK_LIBRARY;

static DISPOSAL: OnceLock<Disposal> = OnceLock::new();

/// How GSK disposes of an OpenGL renderer, and how GDK clears the current context.
struct Disposal {
    dispose: unsafe extern "C" fn(*mut GObject),
    clear_context: unsafe extern "C" fn(),
}

unsafe extern "C" fn dispose_renderer(renderer: *mut GObject) {
    let Some(disposal) = DISPOSAL.get() else {
        return;
    };
    // SAFETY: GObject passes the live renderer it disposes.
    unsafe {
        (disposal.dispose)(renderer);
        (disposal.clear_context)();
    }
}

/// Changes the class of GSK's OpenGL renderers, or returns `None` where GTK is missing.
fn replace_dispose() -> Option<()> {
    let library = LibraryHandle::open(GTK_LIBRARY, false).ok()?;
    // SAFETY: each symbol has the signature its header declares. The class of a `GObject` type
    // starts with a `GObjectClass`, and the reference taken here keeps it.
    unsafe {
        let get_type: unsafe extern "C" fn() -> GType = library
            .resolve_symbol("gsk_gl_renderer_get_type", true)
            .ok()??;
        let clear_context = library
            .resolve_symbol("gdk_gl_context_clear_current", true)
            .ok()??;
        let class = g_type_class_ref(get_type()).cast::<GObjectClass>();
        let disposal = Disposal {
            dispose: (*class).dispose?,
            clear_context,
        };
        if DISPOSAL.set(disposal).is_ok() {
            (*class).dispose = Some(dispose_renderer);
        }
    }

    Some(())
}

/// Clears the current OpenGL context whenever one of GSK's OpenGL renderers is disposed, which GSK
/// leaves current when it unrealizes the renderer. Call it before the first renderer is created.
#[napi(catch_unwind)]
pub fn clear_context_after_renderers() {
    replace_dispose();
}
