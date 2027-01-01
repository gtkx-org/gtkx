use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::ptr::NonNull;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

use glib::prelude::{ObjectExt as _, ObjectType as _};
use glib::translate::{Borrowed, IntoGlib as _, from_glib_borrow};
use napi::bindgen_prelude::*;
use napi::{Env, sys};
use petgraph::algo::kosaraju_scc;
use petgraph::graphmap::DiGraphMap;

use crate::api::keep_while_followed::pass_to_followed_model;
use crate::handle::{Handle, surface};
use crate::host::callback_error::CallbackErrorScope;
use crate::host::panic_handler::guard_ffi_boundary;
use crate::host::release_queue::{self, Owner};
use crate::host::{collection, node_env};
use crate::value::roots;

pub(crate) const BORROW_ROOT: &str = "wrapper-borrow";

pub struct WrapperHandle {
    napi_ref: Cell<sys::napi_ref>,
    bound_ref: Cell<sys::napi_ref>,
    generation: Cell<u64>,
    wrapper_strong: Cell<bool>,
    is_retained: Cell<bool>,
    holds_toggle: Cell<bool>,
    notification_id: usize,
    handlers: RefCell<Vec<std::ffi::c_ulong>>,
    leases: Cell<usize>,
    /// The reference the open leases share once the toggle reference is given up.
    leased_object: Cell<Option<glib::Object>>,
    /// The object, once [`detach_owned`] gave up the toggle reference.
    detached_object: Cell<Option<glib::WeakRef<glib::Object>>>,
}

/// Keeps an object alive for one operation through the toggle reference its wrapper holds. A
/// reference of its own would notify the toggle reference when it is taken and when it is dropped.
pub(crate) struct WrapperLease {
    wrapper: Rc<WrapperHandle>,
    gobject: *mut glib::gobject_ffi::GObject,
}

impl WrapperLease {
    /// Returns `None` when the wrapper holds no toggle reference.
    ///
    /// # Safety
    ///
    /// `wrapper` must be the wrapper of `gobject`, on the thread `install` ran on.
    pub(crate) unsafe fn take(
        wrapper: Rc<WrapperHandle>,
        gobject: *mut glib::gobject_ffi::GObject,
    ) -> Option<Self> {
        if !wrapper.holds_toggle.get() {
            return None;
        }
        if wrapper.leases.get() == 0 {
            // Reading the wrapper keeps it from being collected until the handle scope of the
            // operation closes, even when the operation drops the object's other references.
            reference_value(node_env::env().raw(), wrapper.napi_ref.get());
        }
        wrapper.leases.set(wrapper.leases.get() + 1);

        Some(Self { wrapper, gobject })
    }

    pub(crate) fn release(self) {
        let leases = self.wrapper.leases.get() - 1;
        self.wrapper.leases.set(leases);
        if leases > 0 {
            return;
        }
        if let Some(object) = self.wrapper.leased_object.take() {
            surface::release(object);
            return;
        }
        // SAFETY: the toggle reference, which `settle_leases` replaces before it is given up, still
        // holds the object.
        if unsafe { borrow_object(self.gobject) }.ref_count() == 1 {
            apply_wrapper_level(&self.wrapper, self.wrapper.napi_ref.get(), false);
            collection::request();
        }
    }
}

struct WrapperBorrow {
    id: usize,
    owner: usize,
    dependent: usize,
    owner_handle: Handle,
    dependent_handle: Handle,
    clear: Handle,
}

impl WrapperBorrow {
    fn clear(&self, env: &Env) -> Result<()> {
        let _owner_lease = crate::api::native_result(
            "clearing wrapper borrow",
            self.owner_handle.acquire_lease(),
        )?;
        let _dependent_lease = crate::api::native_result(
            "clearing wrapper borrow",
            self.dependent_handle.acquire_lease(),
        )?;
        let owner = self.owner_handle.as_gobject_ptr().ok_or_else(|| {
            Error::from_reason("The borrowed pointer owner is no longer a live GObject")
        })?;
        let clear = crate::api::native_result(
            "clearing wrapper borrow",
            self.clear.lifecycle_function_ptr(),
        )?;
        if let Some(wrapper) = unsafe { wrapper_value(env, owner) } {
            roots::remove(*env, wrapper.into_unknown(env)?, BORROW_ROOT)?;
        }
        let clear = unsafe {
            std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void, *mut c_void)>(
                clear,
            )
        };
        unsafe { clear(owner.cast(), std::ptr::null_mut()) };

        Ok(())
    }
}

impl WrapperHandle {
    /// Whether the wrapper's toggle reference holds the object, which then lives until this
    /// thread gives that reference up.
    pub(crate) fn holds_toggle(&self) -> bool {
        self.holds_toggle.get()
    }

    pub(crate) fn is_reachable(&self) -> bool {
        reference_value(node_env::env().raw(), self.napi_ref.get()).is_some()
    }
}

/// The value `napi_ref` refers to, or `None` for a null reference or one whose value was collected.
fn reference_value(env: sys::napi_env, napi_ref: sys::napi_ref) -> Option<sys::napi_value> {
    if napi_ref.is_null() {
        return None;
    }
    let mut value = std::ptr::null_mut();
    // SAFETY: every non-null reference this module holds was created in `env` and is nulled
    // before `schedule_cleanup` deletes it, and a collected value reads back as null.
    unsafe { sys::napi_get_reference_value(env, napi_ref, &raw mut value) };

    (!value.is_null()).then_some(value)
}

pub(crate) unsafe fn track_handle(gobject: *mut glib::gobject_ffi::GObject, handle: &Handle) {
    if let Some(wrapper) = unsafe { handle_qdata(gobject) } {
        handle.track_wrapper(unsafe { wrapper.as_ref() });
    }
}

thread_local! {
    static LIVE_TOGGLE_REFS: RefCell<HashMap<usize, usize>> = RefCell::new(HashMap::new());
    static WRAPPER_BORROWS: RefCell<HashMap<usize, WrapperBorrow>> = RefCell::new(HashMap::new());
}

static NEXT_NOTIFICATION: AtomicUsize = AtomicUsize::new(1);
static NEXT_BORROW: AtomicUsize = AtomicUsize::new(1);
static TOGGLE_OWNERS: LazyLock<Mutex<HashMap<usize, Arc<Owner>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn next_identity(counter: &AtomicUsize) -> usize {
    counter
        .try_update(Ordering::Relaxed, Ordering::Relaxed, |id| id.checked_add(1))
        .expect("native identities exhausted")
}

/// Adds the toggle reference `handle` has on `gobject`, and starts tracking it.
///
/// # Safety
///
/// `gobject` must be live and described by `handle`, which has no toggle reference on it, on the
/// thread `install` ran on.
unsafe fn add_toggle_ref(gobject: *mut glib::gobject_ffi::GObject, handle: &WrapperHandle) {
    TOGGLE_OWNERS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .insert(handle.notification_id, release_queue::owner());
    LIVE_TOGGLE_REFS.with_borrow_mut(|live| {
        live.insert(gobject as usize, handle.notification_id);
    });
    handle.holds_toggle.set(true);
    // SAFETY: the caller passes a live object.
    unsafe {
        glib::gobject_ffi::g_object_add_toggle_ref(
            gobject,
            Some(on_toggle_notify),
            toggle_data(handle),
        );
    }
}

/// Stops tracking the toggle reference `handle` has on `gobject`, which it does not remove.
fn unregister_toggle(gobject: *mut glib::gobject_ffi::GObject, handle: &WrapperHandle) {
    TOGGLE_OWNERS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .remove(&handle.notification_id);
    LIVE_TOGGLE_REFS.with_borrow_mut(|live| {
        live.remove(&(gobject as usize));
    });
}

fn quark() -> glib::Quark {
    static QUARK: LazyLock<glib::Quark> =
        LazyLock::new(|| glib::Quark::from_static_str(glib::gstr!("gtkx-wrapper-ref")));
    *QUARK
}

unsafe fn borrow_object(gobject: *mut glib::gobject_ffi::GObject) -> Borrowed<glib::Object> {
    unsafe { from_glib_borrow(gobject) }
}

/// The record [`install`] stored on `gobject`, which may have no reference left while it is finalized:
/// glib-rs asserts in a debug build that an object it borrows has one.
///
/// # Safety
///
/// `gobject` must point to an object whose memory is not freed yet.
unsafe fn handle_qdata(
    gobject: *mut glib::gobject_ffi::GObject,
) -> Option<NonNull<Rc<WrapperHandle>>> {
    // SAFETY: the caller passes an object that is still allocated.
    let handle = unsafe { glib::gobject_ffi::g_object_get_qdata(gobject, quark().into_glib()) };

    NonNull::new(handle.cast())
}

/// Whether `gobject` lost its JavaScript wrapper for good and the wrapper's cleanup has not finished:
/// nothing but the wrapper held the object when it was garbage-collected, or the cleanup is releasing
/// the object, which may dispose it. An object that native code may still hold gets a new wrapper
/// until then.
///
/// # Safety
///
/// `gobject` must be live, on the thread `install` ran on.
pub(crate) unsafe fn is_collected(gobject: *mut glib::gobject_ffi::GObject) -> bool {
    unsafe { handle_qdata(gobject) }.is_some_and(|handle| {
        let handle = unsafe { handle.as_ref() };
        !handle.is_reachable() && (handle.is_retained.get() || !handle.holds_toggle.get())
    })
}

/// Keeps the object's current wrapper alive for as long as native code references the object, as
/// every wrapper JavaScript state is stored on must be. A wrapper installed without being retained
/// is collected once JavaScript no longer references it.
///
/// # Safety
///
/// `gobject` must be live, on the thread `install` ran on.
pub(crate) unsafe fn retain(gobject: *mut glib::gobject_ffi::GObject) {
    let Some(handle) = (unsafe { handle_qdata(gobject) }) else {
        return;
    };
    let handle = unsafe { handle.as_ref() };
    if handle.is_retained.replace(true) || !handle.holds_toggle.get() {
        return;
    }
    let strong = unsafe { borrow_object(gobject) }.ref_count() > 1;
    apply_wrapper_level(handle, handle.napi_ref.get(), strong);
}

/// Records a signal handler connected through the object's current wrapper, so it is disconnected
/// once that wrapper is collected, before the object is released, and retains the wrapper, whose
/// JavaScript state holds the handler. Handlers that are no longer connected are forgotten as the
/// record grows.
///
/// # Safety
///
/// `gobject` must be live, on the thread `install` ran on.
pub(crate) unsafe fn add_handler(
    gobject: *mut glib::gobject_ffi::GObject,
    handler: std::ffi::c_ulong,
) {
    let Some(handle) = (unsafe { handle_qdata(gobject) }) else {
        return;
    };
    unsafe { retain(gobject) };
    let mut handlers = unsafe { handle.as_ref() }.handlers.borrow_mut();
    if handlers.len() == handlers.capacity() {
        handlers.retain(|&id| unsafe {
            glib::gobject_ffi::g_signal_handler_is_connected(gobject, id) != 0
        });
    }
    handlers.push(handler);
}

/// Disconnects the signal handlers connected through the wrapper `handle` describes.
///
/// # Safety
///
/// `gobject` must be live, on the thread `install` ran on.
unsafe fn disconnect_handlers(gobject: *mut glib::gobject_ffi::GObject, handle: &WrapperHandle) {
    for handler in handle.handlers.take() {
        unsafe {
            if glib::gobject_ffi::g_signal_handler_is_connected(gobject, handler) != 0 {
                glib::gobject_ffi::g_signal_handler_disconnect(gobject, handler);
            }
        }
    }
}

pub(crate) unsafe fn active_identity(gobject: *mut glib::gobject_ffi::GObject) -> Option<usize> {
    let handle = unsafe { handle_qdata(gobject) }?;
    let handle = unsafe { handle.as_ref() };

    (!handle.napi_ref.get().is_null() && handle.generation.get() != 0 && handle.holds_toggle.get())
        .then_some(handle.notification_id)
}

pub(crate) fn set_borrow(
    owner: usize,
    dependent: usize,
    owner_handle: Handle,
    dependent_handle: Handle,
    clear: Handle,
) {
    let id = next_identity(&NEXT_BORROW);
    WRAPPER_BORROWS.with_borrow_mut(|borrows| {
        borrows.insert(
            owner,
            WrapperBorrow {
                id,
                owner,
                dependent,
                owner_handle,
                dependent_handle,
                clear,
            },
        );
    });
}

pub(crate) fn clear_borrow(owner: usize) {
    WRAPPER_BORROWS.with_borrow_mut(|borrows| {
        borrows.remove(&owner);
    });
}

pub(crate) fn retire_borrows() {
    WRAPPER_BORROWS.with_borrow_mut(HashMap::clear);
}

fn borrow_ids(identity: usize) -> Vec<(usize, usize)> {
    WRAPPER_BORROWS.with_borrow(|borrows| {
        borrows
            .iter()
            .filter_map(|(&owner, borrow)| {
                (owner == identity || borrow.dependent == identity).then_some((owner, borrow.id))
            })
            .collect()
    })
}

fn take_borrow(owner: usize, id: usize) -> Option<WrapperBorrow> {
    WRAPPER_BORROWS.with_borrow_mut(|borrows| {
        if borrows.get(&owner)?.id != id {
            return None;
        }

        borrows.remove(&owner)
    })
}

fn release_borrows(identity: usize) -> bool {
    for (owner, id) in borrow_ids(identity) {
        let Some(borrow) = take_borrow(owner, id) else {
            continue;
        };
        let mut succeeded = false;
        if node_env::try_env().is_some() {
            node_env::run_dispatch_scope(|| {
                let env = node_env::env();
                match borrow.clear(&env) {
                    Ok(()) => succeeded = true,
                    Err(error) => CallbackErrorScope::deliver(env, error),
                }
            });
        }
        if !succeeded {
            WRAPPER_BORROWS.with_borrow_mut(|borrows| {
                borrows.entry(borrow.owner).or_insert(borrow);
            });
            return false;
        }
    }

    true
}

fn apply_wrapper_level(handle: &WrapperHandle, napi_ref: sys::napi_ref, strong: bool) {
    if napi_ref.is_null() || handle.wrapper_strong.replace(strong) == strong {
        return;
    }
    let mut count: u32 = 0;
    unsafe {
        if strong {
            sys::napi_reference_ref(node_env::env().raw(), napi_ref, &raw mut count);
        } else {
            sys::napi_reference_unref(node_env::env().raw(), napi_ref, &raw mut count);
        }
    }
}

/// # Safety
///
/// `gobject` must be a non-null pointer to a live `GObject` that the caller holds a strong
/// reference to for the duration of the call. It must be called on the thread `install` ran on:
/// the handle stored in the object's qdata is an `Rc` and is not safe to reach from any other
/// thread. The returned `napi_ref` is null when no wrapper is installed, and otherwise stays valid
/// only until `schedule_cleanup` deletes it.
pub unsafe fn wrapper_ref(gobject: *mut glib::gobject_ffi::GObject) -> sys::napi_ref {
    match unsafe { handle_qdata(gobject) } {
        Some(nn) => unsafe { nn.as_ref() }.napi_ref.get(),
        None => std::ptr::null_mut(),
    }
}

/// # Safety
///
/// `gobject` must be a non-null pointer to a live `GObject` that the caller holds a strong
/// reference to for the duration of the call, and the call must happen on the thread `install` ran
/// on, because the qdata it inspects holds a non-`Send` `Rc`. The returned object borrows the
/// environment and stays valid only for the current native call.
pub unsafe fn wrapper_value(
    env: &Env,
    gobject: *mut glib::gobject_ffi::GObject,
) -> Option<Object<'_>> {
    let raw_value = reference_value(env.raw(), unsafe { wrapper_ref(gobject) })?;

    unsafe { Object::from_napi_value(env.raw(), raw_value) }.ok()
}

/// The handle the object's wrapper was bound to when it was installed, while that wrapper is still
/// installed and both it and the handle are reachable, so a decoded object can name its wrapper
/// without a new handle. A wrapper that [`detach_owned`] detached holds the object again, since
/// JavaScript can keep what it decodes for longer than native code does.
///
/// # Safety
///
/// As for [`wrapper_value`].
pub unsafe fn bound_handle(
    env: &Env,
    gobject: *mut glib::gobject_ffi::GObject,
) -> Option<Unknown<'_>> {
    // SAFETY: the caller passes a live object on the thread `install` ran on, so its qdata holds
    // the `Rc` this thread installed, and nothing replaces or steals it before this returns. The
    // qdata is on the object itself, so an object that reuses a freed one's address starts
    // without it.
    let handle = unsafe { handle_qdata(gobject)?.as_ref() };
    reference_value(env.raw(), handle.napi_ref.get())?;
    let raw_value = reference_value(env.raw(), handle.bound_ref.get())?;
    if !handle.holds_toggle.get() {
        // SAFETY: as above.
        unsafe { reattach(gobject, handle) };
    }

    // SAFETY: `raw_value` is a live value of `env` that `reference_value` just read.
    unsafe { Unknown::from_napi_value(env.raw(), raw_value) }.ok()
}

fn release_outgoing_ref(napi_ref: sys::napi_ref, was_strong: bool) {
    if napi_ref.is_null() || !was_strong {
        return;
    }
    let mut count: u32 = 0;
    unsafe { sys::napi_reference_unref(node_env::env().raw(), napi_ref, &raw mut count) };
}

/// Installs `napi_ref`'s wrapper on `gobject`, bound to the handle `bound_ref` refers to. A
/// retained wrapper stays alive for as long as native code references the object; any other
/// wrapper is collected once JavaScript no longer references it, until [`retain`] retains it.
///
/// # Safety
///
/// `gobject` must be a non-null pointer to a live `GObject`, and the caller must hold a strong
/// reference to it across the call, as `g_object_add_toggle_ref` requires. `napi_ref` must be a
/// live reference created in the Node environment installed on the current thread, with one
/// reference count transferred to the wrapper when `is_retained` and none otherwise, and
/// `bound_ref` a live reference with no count in the same environment: the caller must not delete
/// either, `schedule_cleanup` does. The call must happen on the thread the Node environment is
/// installed on, since it stores a non-`Send` `Rc` in the object's qdata and registers a toggle
/// reference whose notify callback resyncs against this thread.
pub unsafe fn install(
    gobject: *mut glib::gobject_ffi::GObject,
    napi_ref: sys::napi_ref,
    bound_ref: sys::napi_ref,
    is_retained: bool,
) -> (Rc<WrapperHandle>, u64) {
    if let Some(nn) = unsafe { handle_qdata(gobject) } {
        let handle = unsafe { nn.as_ref() };
        if handle.holds_toggle.get() {
            let generation = handle.generation.get() + 1;
            let outgoing = handle.napi_ref.replace(napi_ref);
            handle.bound_ref.set(bound_ref);
            let outgoing_was_strong = handle.wrapper_strong.replace(is_retained);
            handle.is_retained.set(is_retained);
            handle.generation.set(generation);
            release_outgoing_ref(outgoing, outgoing_was_strong);
            unsafe { disconnect_handlers(gobject, handle) };
            return (Rc::clone(handle), generation);
        }
        unsafe {
            drop(borrow_object(gobject).steal_qdata::<Rc<WrapperHandle>>(quark()));
        }
    }
    let handle = Rc::new(WrapperHandle {
        napi_ref: Cell::new(napi_ref),
        bound_ref: Cell::new(bound_ref),
        generation: Cell::new(1),
        wrapper_strong: Cell::new(is_retained),
        is_retained: Cell::new(is_retained),
        holds_toggle: Cell::new(false),
        notification_id: next_identity(&NEXT_NOTIFICATION),
        handlers: RefCell::new(Vec::new()),
        leases: Cell::new(0),
        leased_object: Cell::new(None),
        detached_object: Cell::new(None),
    });
    unsafe {
        borrow_object(gobject).set_qdata::<Rc<WrapperHandle>>(quark(), Rc::clone(&handle));
        add_toggle_ref(gobject, &handle);
    }
    (handle, 1)
}

/// # Safety
///
/// `gobject` must be null, or a pointer to a `GObject` that stays live until the idle callback
/// this queues has run: the wrapper's own toggle reference keeps it alive until this removes it.
/// It must be called on the thread `install` ran on, whose main context dispatches the callback,
/// because the qdata it steals holds a non-`Send` `Rc`. `napi_ref` and `bound_ref` must be the
/// references `install` received for `generation`, which this deletes.
pub unsafe fn schedule_cleanup(
    env: sys::napi_env,
    handle: Option<Rc<WrapperHandle>>,
    generation: u64,
    gobject: *mut glib::gobject_ffi::GObject,
    napi_ref: sys::napi_ref,
    bound_ref: sys::napi_ref,
) {
    if let Some(handle) = &handle
        && handle.generation.get() == generation
    {
        handle.napi_ref.set(std::ptr::null_mut());
        handle.bound_ref.set(std::ptr::null_mut());
        handle.wrapper_strong.set(false);
    }
    // SAFETY: the caller transfers the two references `install` received for `generation`,
    // which nothing else deletes, and the handle no longer refers to them once its generation matched.
    unsafe {
        sys::napi_delete_reference(env, napi_ref);
        sys::napi_delete_reference(env, bound_ref);
    }
    release_queue::defer(move || {
        let Some(handle) = handle else {
            return;
        };
        if handle.generation.get() != generation || !handle.holds_toggle.get() {
            return;
        }
        if !release_borrows(handle.notification_id) {
            return;
        }
        if handle.generation.get() != generation {
            return;
        }
        // SAFETY: the toggle reference this cleanup gives up still holds the object.
        unsafe { settle_leases(gobject, &handle) };
        handle.generation.set(0);
        handle.holds_toggle.set(false);
        unregister_toggle(gobject, &handle);
        unsafe { disconnect_handlers(gobject, &handle) };
        let borrowed = unsafe { borrow_object(gobject) };
        let finalized = crate::handle::finalization_flag(&borrowed);
        let doomed_surface = surface::awaits_destroy(&borrowed).then(|| (*borrowed).clone());
        unsafe { remove_toggle_ref(gobject, &handle, &finalized) };
        if let Some(object) = doomed_surface {
            surface::release(object);
        }
    });
}

/// Gives the open leases on `gobject` a reference of their own, so its toggle reference can be given
/// up.
///
/// # Safety
///
/// `gobject` must be live and described by `handle`, on the thread `install` ran on.
unsafe fn settle_leases(gobject: *mut glib::gobject_ffi::GObject, handle: &WrapperHandle) {
    if handle.leases.get() > 0 {
        // SAFETY: the caller passes a live object.
        let object = unsafe { borrow_object(gobject) }.clone();
        handle.leased_object.set(Some(object));
    }
}

/// Removes `handle` from the object it describes, unless a newer wrapper replaced it meanwhile.
/// The record stays on the object while the toggle reference is removed, so the object counts as
/// collected while it is disposed.
///
/// # Safety
///
/// `gobject` must be live, on the thread `install` ran on.
unsafe fn forget_handle(gobject: *mut glib::gobject_ffi::GObject, handle: &Rc<WrapperHandle>) {
    let is_current = unsafe { handle_qdata(gobject) }
        .is_some_and(|current| Rc::ptr_eq(unsafe { current.as_ref() }, handle));
    if is_current {
        unsafe {
            drop(borrow_object(gobject).steal_qdata::<Rc<WrapperHandle>>(quark()));
        }
    }
}

/// Removes the toggle reference `handle` has on `gobject`, then `handle` itself from an object that
/// the removal did not finalize.
///
/// # Safety
///
/// `gobject` must be live and still have the toggle reference `install` added for `handle`, on the
/// thread `install` ran on. `finalized` must be the object's finalization flag.
unsafe fn remove_toggle_ref(
    gobject: *mut glib::gobject_ffi::GObject,
    handle: &Rc<WrapperHandle>,
    finalized: &AtomicBool,
) {
    // SAFETY: the caller passes a live object.
    pass_to_followed_model(&*unsafe { borrow_object(gobject) });
    // SAFETY: the object still has the toggle reference `install` added with the same callback and
    // data.
    unsafe {
        glib::gobject_ffi::g_object_remove_toggle_ref(
            gobject,
            Some(on_toggle_notify),
            toggle_data(handle),
        );
    }
    if !finalized.load(Ordering::Acquire) {
        // SAFETY: the object outlived the removal, on the thread `install` ran on.
        unsafe { forget_handle(gobject, handle) };
    }
}

fn is_live_toggle(gobject: usize, notification_id: usize) -> bool {
    LIVE_TOGGLE_REFS.with_borrow(|live| live.get(&gobject) == Some(&notification_id))
}

/// Whether the wrapper's own toggle reference is the only reference left on `gobject`, while the
/// wrapper is still installed.
///
/// # Safety
///
/// `gobject` must be live, which holds for every object `LIVE_TOGGLE_REFS` lists, and the call
/// must happen on the thread `install` ran on.
unsafe fn is_unowned(gobject: usize, notification_id: usize) -> bool {
    let gobject = gobject as *mut glib::gobject_ffi::GObject;
    let Some(handle) = (unsafe { handle_qdata(gobject) }) else {
        return false;
    };
    let handle = unsafe { handle.as_ref() };
    let borrowed = unsafe { borrow_object(gobject) };

    handle.notification_id == notification_id
        && !handle.napi_ref.get().is_null()
        && handle.generation.get() != 0
        && borrowed.ref_count() == 1
        && !surface::awaits_destroy(&borrowed)
}

fn is_registered_instance(object: &glib::Object) -> bool {
    crate::api::register_class::is_registered_type(object.type_())
}

fn field_objects_key() -> glib::Quark {
    glib::Quark::from_static_str(glib::gstr!("gtkx-field-objects"))
}

/// The instances of registered classes that keep the objects their JavaScript fields hold until they
/// are finalized, as the fields of a C instance do, so their overrides can still use those objects
/// as the application quits.
struct FieldOwners<'a> {
    find_field_objects: &'a dyn Fn(Object<'_>) -> Result<Vec<glib::Object>>,
    owners: Vec<glib::WeakRef<glib::Object>>,
}

impl FieldOwners<'_> {
    /// The objects the fields of `owner` hold.
    fn find_objects(&self, owner: &glib::Object) -> Result<Vec<glib::Object>> {
        let env = node_env::env();

        unsafe { wrapper_value(&env, owner.as_ptr()) }
            .map_or_else(|| Ok(Vec::new()), self.find_field_objects)
    }

    /// Makes `owner` keep `objects`.
    fn keep(&mut self, owner: &glib::Object, objects: Vec<glib::Object>) {
        unsafe { owner.set_qdata(field_objects_key(), objects) };
        self.owners.push(owner.downgrade());
    }

    /// Takes the field objects from the owners that are still alive, oldest first. One of them can
    /// be what keeps its owner alive, in a reference cycle, and it tends to be older than the
    /// objects the owner's overrides use, which then outlive the owner.
    fn take_objects(&mut self) -> Vec<glib::Object> {
        let mut objects: Vec<_> = std::mem::take(&mut self.owners)
            .iter()
            .filter_map(glib::WeakRef::upgrade)
            .filter_map(|owner| unsafe {
                owner.steal_qdata::<Vec<glib::Object>>(field_objects_key())
            })
            .flatten()
            .collect();
        objects.sort_by_cached_key(|object| {
            unsafe { handle_qdata(object.as_ptr()) }
                .map(|handle| unsafe { handle.as_ref() }.notification_id)
        });

        objects
    }
}

/// Drops the toggle reference of an object that native code still references, so it is disposed
/// when its native owners let it go, as in C, instead of when its wrapper is collected. The wrapper
/// stays installed and strongly held, so the object's JavaScript state outlives its disposal; a
/// later wrapper for an object that survives starts afresh. Returns the objects its fields hold,
/// which an instance of a registered class then references. An object that JavaScript gets again
/// before it is disposed is no longer detached.
///
/// # Safety
///
/// `gobject` must be live and listed in `LIVE_TOGGLE_REFS`, on the thread `install` ran on.
unsafe fn detach_owned(
    gobject: *mut glib::gobject_ffi::GObject,
    field_owners: &mut FieldOwners<'_>,
) -> Result<Vec<glib::Object>> {
    let Some(handle) = (unsafe { handle_qdata(gobject) }) else {
        return Ok(Vec::new());
    };
    let handle = Rc::clone(unsafe { handle.as_ref() });
    let object = unsafe { borrow_object(gobject) };
    if object.ref_count() < 2
        || surface::is_surface(&object)
        || !borrow_ids(handle.notification_id).is_empty()
    {
        return Ok(Vec::new());
    }
    let field_objects = if is_registered_instance(&object) {
        let field_objects = field_owners.find_objects(&object)?;
        field_owners.keep(&object, field_objects.clone());
        field_objects
    } else {
        Vec::new()
    };
    pass_to_followed_model(&object);
    unregister_toggle(gobject, &handle);
    apply_wrapper_level(&handle, handle.napi_ref.get(), true);
    handle.holds_toggle.set(false);
    handle.detached_object.set(Some(object.downgrade()));
    unsafe {
        glib::gobject_ffi::g_object_remove_toggle_ref(
            gobject,
            Some(on_toggle_notify),
            toggle_data(&handle),
        );
    }

    Ok(field_objects)
}

/// Gives an object that [`detach_owned`] detached its toggle reference back. An object being disposed
/// takes none, since the reference would revive it.
///
/// # Safety
///
/// `gobject` must be live and described by `handle`, on the thread `install` ran on.
unsafe fn reattach(gobject: *mut glib::gobject_ffi::GObject, handle: &WrapperHandle) {
    let detached = handle.detached_object.take();
    if let Some(_object) = detached.and_then(|object| object.upgrade()) {
        // SAFETY: `_object` keeps the object alive, and its wrapper has no toggle reference.
        unsafe { add_toggle_ref(gobject, handle) };
    }
}

fn detach_owned_objects(field_owners: &mut FieldOwners<'_>) -> Result<()> {
    let mut owned: Vec<_> = LIVE_TOGGLE_REFS.with_borrow(|live| {
        live.iter()
            .filter(|&(&gobject, _)| {
                unsafe { borrow_object(gobject as *mut glib::gobject_ffi::GObject) }.ref_count() > 1
            })
            .map(|(&gobject, &id)| (gobject, id))
            .collect()
    });
    while let Some((gobject, id)) = owned.pop() {
        if !is_live_toggle(gobject, id) {
            continue;
        }
        let field_objects =
            unsafe { detach_owned(gobject as *mut glib::gobject_ffi::GObject, field_owners) }?;
        LIVE_TOGGLE_REFS.with_borrow(|live| {
            owned.extend(field_objects.iter().filter_map(|object| {
                let gobject = object.as_ptr() as usize;
                live.get(&gobject).map(|&id| (gobject, id))
            }));
        });
    }

    Ok(())
}

/// Makes each of `instances`, `(object, notification id)` pairs of registered classes in the order
/// they were first wrapped, keep the other objects its fields hold, and returns them in release
/// order. An instance that a field of another one holds waits for that one instead, unless they hold
/// each other.
fn order_instances(
    instances: Vec<(usize, usize)>,
    field_owners: &mut FieldOwners<'_>,
) -> Result<Vec<(usize, usize)>> {
    let mut holders = DiGraphMap::<_, ()>::new();
    for &(gobject, id) in instances.iter().rev() {
        holders.add_node((id, gobject));
    }
    for (gobject, id) in instances {
        let object = unsafe { borrow_object(gobject as *mut glib::gobject_ffi::GObject) };
        let mut field_objects = field_owners.find_objects(&object)?;
        field_objects.retain(|held| {
            let held = held.as_ptr() as usize;
            let instance = LIVE_TOGGLE_REFS
                .with_borrow(|live| live.get(&held).map(|&id| (id, held)))
                .filter(|&instance| holders.contains_node(instance));
            if let Some(instance) = instance {
                holders.add_edge(instance, (id, gobject), ());
            }
            instance.is_none()
        });
        field_owners.keep(&object, field_objects);
    }

    Ok(kosaraju_scc(&holders)
        .into_iter()
        .flat_map(|mut instances| {
            instances.sort_unstable();
            instances
        })
        .map(|(id, gobject)| (gobject, id))
        .collect())
}

/// The objects only their wrappers reference that come first in the release order, as
/// `(object, notification id)` pairs: instances of registered classes, and once none is left the
/// others, newest first.
fn next_unowned_objects(
    visited: &HashSet<usize>,
    field_owners: &mut FieldOwners<'_>,
) -> Result<Vec<(usize, usize)>> {
    let mut unowned: Vec<_> = LIVE_TOGGLE_REFS.with_borrow(|live| {
        live.iter()
            .filter(|&(&gobject, &id)| !visited.contains(&id) && unsafe { is_unowned(gobject, id) })
            .map(|(&gobject, &id)| {
                let object = unsafe { borrow_object(gobject as *mut glib::gobject_ffi::GObject) };
                (is_registered_instance(&object), id, gobject)
            })
            .collect()
    });
    let registered = unowned.iter().any(|&(is_registered, ..)| is_registered);
    unowned.retain(|&(is_registered, ..)| is_registered == registered);
    unowned.sort_unstable_by_key(|&(_, id, _)| id);
    let unowned = unowned.into_iter().map(|(_, id, gobject)| (gobject, id));
    if registered {
        return order_instances(unowned.collect(), field_owners);
    }

    Ok(unowned.rev().collect())
}

/// Drops the toggle reference of an object that only its wrapper still references, which disposes
/// and finalizes it while JavaScript runs. The wrapper stays installed during disposal, so the
/// object's own JavaScript vfuncs and signal handlers still reach it, and is detached afterwards:
/// the JavaScript wrapper stays collectable and its handle reports the object as ended.
///
/// # Safety
///
/// `gobject` must be live and listed in `LIVE_TOGGLE_REFS`, on the thread `install` ran on.
unsafe fn release_unowned_object(gobject: *mut glib::gobject_ffi::GObject) {
    let Some(handle) = (unsafe { handle_qdata(gobject) }) else {
        return;
    };
    let handle = Rc::clone(unsafe { handle.as_ref() });
    let generation = handle.generation.get();
    if !release_borrows(handle.notification_id)
        || handle.generation.get() != generation
        || unsafe { borrow_object(gobject) }.ref_count() != 1
    {
        return;
    }
    let finalized = crate::handle::finalization_flag(&*unsafe { borrow_object(gobject) });
    unregister_toggle(gobject, &handle);
    handle.holds_toggle.set(false);
    unsafe { remove_toggle_ref(gobject, &handle, &finalized) };
    let napi_ref = handle.napi_ref.replace(std::ptr::null_mut());
    handle.bound_ref.set(std::ptr::null_mut());
    release_outgoing_ref(napi_ref, handle.wrapper_strong.replace(false));
    handle.generation.set(0);
}

/// Gives up every toggle reference wrappers hold while JavaScript can still run, so teardown that
/// calls back into JavaScript, such as a view clearing a JavaScript list model or a subclass's
/// `vfuncDispose`, runs as it does during the application's run. Pending cleanup runs first, and
/// handles only JavaScript holds give up the object references they keep.
/// Objects native code still references keep their wrappers but lose the toggle references, so
/// each is disposed when its native owners let it go, as in C, often inside the teardown of an
/// object released here; objects GTK keeps until the process ends are never disposed. Objects only
/// their wrappers reference are then released, which can leave more of them, until none is left.
/// Instances of registered classes go first, in the order they were first wrapped, so their
/// overrides still find the objects their JavaScript state holds, such as those their constructors
/// created. The others go newest first, so each goes before the objects that existed when
/// JavaScript got it, which it may depend on, as an object a view passes to JavaScript can depend on
/// state the view owns.
/// An instance of a registered class keeps the objects its fields hold, which `find_field_objects`
/// returns for its wrapper, until it is finalized. An instance that only its wrapper and such a
/// field reference waits for the one with the field instead, unless each holds the other. The field
/// objects of instances that outlive all of this are released last.
/// An object that JavaScript gets from native code meanwhile is held by its wrapper again.
/// Surfaces and objects in a wrapper borrow keep their toggle references for the environment's own
/// teardown.
pub(crate) fn release_unowned(
    find_field_objects: &dyn Fn(Object<'_>) -> Result<Vec<glib::Object>>,
) -> Result<()> {
    LIVE_TOGGLE_REFS.with_borrow(|live| {
        for &gobject in live.keys() {
            let gobject = gobject as *mut glib::gobject_ffi::GObject;
            // SAFETY: a toggle reference holds every listed object, whose qdata describes it.
            unsafe {
                if let Some(handle) = handle_qdata(gobject) {
                    settle_leases(gobject, handle.as_ref());
                }
            }
        }
    });
    let mut visited = HashSet::new();
    let mut field_owners = FieldOwners {
        find_field_objects,
        owners: Vec::new(),
    };
    loop {
        release_queue::flush();
        crate::handle::release_unshared_reference_holders();
        detach_owned_objects(&mut field_owners)?;
        let round = next_unowned_objects(&visited, &mut field_owners)?;
        if round.is_empty() {
            let field_objects = field_owners.take_objects();
            if field_objects.is_empty() {
                return Ok(());
            }
            drop(field_objects);
            continue;
        }
        for (gobject, id) in round {
            if is_live_toggle(gobject, id) && unsafe { is_unowned(gobject, id) } {
                visited.insert(id);
                unsafe { release_unowned_object(gobject as *mut glib::gobject_ffi::GObject) };
            }
        }
    }
}

fn toggle_data(handle: &WrapperHandle) -> *mut c_void {
    handle.notification_id as *mut c_void
}

unsafe extern "C" fn on_toggle_notify(
    data: *mut c_void,
    gobject: *mut glib::gobject_ffi::GObject,
    is_last_ref: glib::ffi::gboolean,
) {
    guard_ffi_boundary("toggle-reference notify", || {
        let notification_id = data as usize;
        let is_live_here = LIVE_TOGGLE_REFS
            .try_with(|live| live.borrow().get(&(gobject as usize)) == Some(&notification_id))
            .unwrap_or(false);
        if is_live_here {
            if !release_queue::is_retiring() {
                unsafe { apply_toggle(gobject, is_last_ref == 0) };
            }
            return;
        }
        let owner = TOGGLE_OWNERS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(&notification_id)
            .cloned();
        let Some(owner) = owner.filter(|owner| !owner.is_current_thread()) else {
            return;
        };

        let gobject_ptr = gobject as usize;
        owner.invoke("toggle-reference resync", move || {
            resync_wrapper_level(gobject_ptr, notification_id);
        });
    });
}

unsafe fn apply_toggle(gobject: *mut glib::gobject_ffi::GObject, strong: bool) {
    let Some(nn) = (unsafe { handle_qdata(gobject) }) else {
        return;
    };
    let handle = unsafe { nn.as_ref() };
    let napi_ref = handle.napi_ref.get();
    let strong = strong || handle.leases.get() > 0;
    apply_wrapper_level(handle, napi_ref, strong && handle.is_retained.get());
    if !strong {
        collection::request();
    }
}

fn resync_wrapper_level(gobject_ptr: usize, notification_id: usize) {
    if release_queue::is_retiring() {
        return;
    }
    if !LIVE_TOGGLE_REFS.with_borrow(|live| live.get(&gobject_ptr) == Some(&notification_id)) {
        return;
    }
    let gobject = gobject_ptr as *mut glib::gobject_ffi::GObject;
    let strong = unsafe { borrow_object(gobject) }.ref_count() > 1;
    unsafe { apply_toggle(gobject, strong) };
}
