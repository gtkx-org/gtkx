use glib::translate::{Borrowed, IntoGlib as _, ToGlibPtr, from_glib_borrow, from_glib_full};
use glib::{self};

use super::prelude::*;
use crate::ffi::lifecycle::TypeResolver;
use crate::handle::{Handle, HandleClass, surface};
use crate::value::wrapper;

unsafe fn keeps_own_construction_ref(gobject_ptr: *mut glib::gobject_ffi::GObject) -> bool {
    unsafe { glib::types::instance_of::<glib::InitiallyUnowned>(gobject_ptr.cast()) }
}

/// Takes the reference the decoded handle owns, sinking a floating one: GIR cannot mark a return as
/// floating, and its floating reference belongs to the caller that receives it. A C caller that
/// lends a floating object to a callback keeps that reference, since it may still sink or release it
/// once the callback returns.
unsafe fn acquire_decoded_ref(
    gobject_ptr: *mut glib::gobject_ffi::GObject,
    ownership: Ownership,
    lent: bool,
) {
    if ownership.is_borrowed() && lent {
        unsafe { glib::gobject_ffi::g_object_ref(gobject_ptr) };
        return;
    }
    let is_floating = unsafe { glib::gobject_ffi::g_object_is_floating(gobject_ptr) != 0 };
    if ownership.is_borrowed() || is_floating {
        unsafe { glib::gobject_ffi::g_object_ref_sink(gobject_ptr) };
    }
}

/// Accounts for the reference a decode receives for an object it answers with the handle the object's
/// wrapper is bound to, as that handle's own release would once the runtime found the wrapper: a
/// transferred or floating reference is taken over and released, and any other one is left alone,
/// since taking and releasing it cancels out.
unsafe fn settle_decoded_ref(
    gobject_ptr: *mut glib::gobject_ffi::GObject,
    ownership: Ownership,
    lent: bool,
) {
    // SAFETY: the caller decodes a live object it holds a reference to for the whole decode.
    let is_floating = unsafe { glib::gobject_ffi::g_object_is_floating(gobject_ptr) != 0 };
    if ownership.is_borrowed() && (lent || !is_floating) {
        return;
    }
    // SAFETY: as above; the reference `acquire_decoded_ref` leaves the decode owning is the one
    // `from_glib_full` takes over and `surface::release` gives up.
    unsafe { acquire_decoded_ref(gobject_ptr, ownership, lent) };
    surface::release(unsafe { from_glib_full(gobject_ptr) });
}

pub(crate) unsafe fn acquire_construction_ref(gobject_ptr: *mut glib::gobject_ffi::GObject) {
    let is_floating = unsafe { glib::gobject_ffi::g_object_is_floating(gobject_ptr) != 0 };
    if !is_floating && unsafe { keeps_own_construction_ref(gobject_ptr) } {
        unsafe { glib::gobject_ffi::g_object_ref(gobject_ptr) };
    }
}

pub(crate) unsafe fn release_construction_ref(gobject_ptr: *mut glib::gobject_ffi::GObject) {
    if unsafe { keeps_own_construction_ref(gobject_ptr) } {
        return;
    }
    unsafe { glib::gobject_ffi::g_object_unref(gobject_ptr) };
}

pub(crate) unsafe fn tracked_gobject_value(
    env: &Env,
    gobject_ptr: *mut glib::gobject_ffi::GObject,
    ownership: Ownership,
    lent: bool,
) -> anyhow::Result<Unknown<'_>> {
    unsafe { acquire_decoded_ref(gobject_ptr, ownership, lent) };

    let object: glib::Object = unsafe { from_glib_full(gobject_ptr) };

    Ok(value::handle_to_unknown(
        env,
        Handle::decoded_gobject(object),
    )?)
}

pub(crate) unsafe fn call_scoped_gobject_value(
    env: &Env,
    gobject_ptr: *mut glib::gobject_ffi::GObject,
) -> anyhow::Result<Unknown<'_>> {
    Ok(value::handle_to_unknown(
        env,
        Handle::borrowed_gobject(gobject_ptr),
    )?)
}

pub(super) unsafe extern "C" fn g_object_unref_wrapper(ptr: *mut c_void) {
    if ptr.is_null() {
        return;
    }
    unsafe {
        glib::gobject_ffi::g_object_unref(ptr.cast::<glib::gobject_ffi::GObject>());
    }
}

unsafe fn object_ref_full(ptr: *mut c_void) -> *mut c_void {
    unsafe { glib::gobject_ffi::g_object_ref(ptr.cast::<glib::gobject_ffi::GObject>()) }.cast()
}

#[derive(Debug, Clone)]
pub struct ObjectCodec {
    pub ownership: Ownership,
    pub is_call_scoped: bool,
    /// Whether a callback returns the object with a floating reference, which its C caller sinks.
    pub is_floating: bool,
    pub type_resolver: Option<TypeResolver>,
}

impl ObjectCodec {
    #[must_use]
    pub fn new(
        ownership: Ownership,
        is_call_scoped: bool,
        is_floating: bool,
        type_resolver: Option<TypeResolver>,
    ) -> Self {
        Self {
            ownership,
            is_call_scoped,
            is_floating,
            type_resolver,
        }
    }

    pub(crate) fn expected_type(&self) -> anyhow::Result<Option<glib::Type>> {
        self.type_resolver
            .as_ref()
            .map_or(Ok(None), TypeResolver::get)
    }

    unsafe fn gobject_value<'e>(
        &self,
        env: &'e Env,
        gobject_ptr: *mut glib::gobject_ffi::GObject,
        ownership: Ownership,
        lent: bool,
    ) -> anyhow::Result<Unknown<'e>> {
        if self.is_call_scoped {
            return unsafe { call_scoped_gobject_value(env, gobject_ptr) };
        }
        // SAFETY: a decode runs on the Node thread, the one `install` runs on, with `gobject_ptr`
        // live for its whole length.
        if let Some(bound) = unsafe { wrapper::bound_handle(env, gobject_ptr) } {
            // SAFETY: as above, with the reference `ownership` and `lent` describe.
            unsafe { settle_decoded_ref(gobject_ptr, ownership, lent) };
            return Ok(bound);
        }

        unsafe { tracked_gobject_value(env, gobject_ptr, ownership, lent) }
    }
}

impl Encoder for ObjectCodec {
    fn object_ptr_context(&self) -> &'static str {
        "Object"
    }

    fn check_instance(&self, handle: &Handle) -> anyhow::Result<()> {
        if let Some(declared) = handle.declared_type() {
            anyhow::bail!(ArgumentTypeError(format!(
                "Expected a GObject instance, got a {declared} value"
            )));
        }
        let Some(expected) = self.expected_type()? else {
            return Ok(());
        };
        let Some(gobject_ptr) = handle.as_gobject_ptr() else {
            anyhow::ensure!(
                handle.class() == HandleClass::Opaque,
                ArgumentTypeError(format!(
                    "Expected an instance of {expected}, got a handle over something that is not a GObject"
                ))
            );

            return Ok(());
        };
        let instance = gobject_ptr.cast::<glib::gobject_ffi::GTypeInstance>();
        let is_a = unsafe {
            glib::gobject_ffi::g_type_check_instance_is_a(instance, expected.into_glib())
        } != 0;
        anyhow::ensure!(
            is_a,
            ArgumentTypeError(format!(
                "Expected an instance of {expected}, got {}",
                unsafe { lossy_c_string(glib::gobject_ffi::g_type_name_from_instance(instance)) }
            ))
        );

        Ok(())
    }

    fn owned_release(&self) -> anyhow::Result<Option<ffi::ReleaseKind>> {
        Ok(self
            .ownership
            .is_full()
            .then_some(ffi::ReleaseKind::ObjectUnref))
    }

    unsafe fn ref_for_transfer(&self, ptr: *mut c_void) -> anyhow::Result<*mut c_void> {
        if self.is_floating && !ptr.is_null() {
            // SAFETY: the caller passes a live object, whose new reference becomes the floating
            // one.
            unsafe {
                let object = object_ref_full(ptr);
                glib::gobject_ffi::g_object_force_floating(object.cast());
                return Ok(object);
            }
        }
        ref_for_full_transfer(self.ownership, ptr, |ptr| {
            Ok(unsafe { object_ref_full(ptr) })
        })
    }
}

impl Decoder for ObjectCodec {
    fn decode_call<'e>(&self, env: &'e Env, stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        self.decode_call_non_null(env, stash, "Object", |object_ptr| unsafe {
            self.gobject_value(
                env,
                object_ptr.cast::<glib::gobject_ffi::GObject>(),
                self.ownership,
                false,
            )
        })
    }

    read_value_non_null!(|self, env, ptr, transfer| unsafe {
        self.gobject_value(
            env,
            ptr.cast::<glib::gobject_ffi::GObject>(),
            transfer,
            false,
        )
    });

    unsafe fn read_lent_value<'e>(
        &self,
        env: &'e Env,
        ptr: *mut c_void,
        _context: &str,
        transfer: Ownership,
    ) -> anyhow::Result<Unknown<'e>> {
        self.decode_non_null(env, ptr, |ptr| unsafe {
            self.gobject_value(
                env,
                ptr.cast::<glib::gobject_ffi::GObject>(),
                transfer,
                true,
            )
        })
    }
}

impl PtrWriter for ObjectCodec {
    write_return_transferred!();

    fn write_value_to_ptr(
        &self,
        _env: &Env,
        slot: ffi::Slot,
        value: Unknown<'_>,
        init: SlotInit,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        if self.ownership.is_borrowed() {
            return write_object_ptr(slot, value, "Object field write", |handle| {
                Encoder::check_instance(self, handle)
            });
        }
        swap_owned_slot(
            slot,
            value,
            init,
            "Object field write",
            |handle| Encoder::check_instance(self, handle),
            |new_ptr| unsafe {
                let borrowed_new: Borrowed<glib::Object> =
                    from_glib_borrow(new_ptr.cast::<glib::gobject_ffi::GObject>());
                ToGlibPtr::<*mut glib::gobject_ffi::GObject>::to_glib_full(&*borrowed_new).cast()
            },
            |old_ptr| unsafe {
                let released: glib::Object =
                    from_glib_full(old_ptr.cast::<glib::gobject_ffi::GObject>());
                drop(released);
            },
        )
    }
}
