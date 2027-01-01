use std::cell::{Cell, OnceCell, RefCell};
use std::collections::HashMap;
use std::ffi::{CString, c_char, c_void};
use std::ops::Deref;
use std::rc::{Rc, Weak};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use ::libffi::{low as libffi_low, middle as libffi};
use glib::gobject_ffi;
use glib::prelude::StaticType as _;
use glib::translate::{IntoGlib as _, IntoGlibPtr as _, ToGlibPtr as _, from_glib_none};
use napi::bindgen_prelude::{
    Either, Function, JsObjectValue, JsRangeError, JsTypeError, JsValue, JsValuesTupleIntoVec,
    Null, Object, ToNapiValue as _, Unknown,
};
use napi::{Env, Property, PropertyAttributes, Status, ValueType};
use napi_derive::napi;
use smallvec::SmallVec;

use crate::ffi::Stash;
use crate::ffi::codec::{
    ArgumentRangeError, ArgumentTypeError, ArrayCodec, ArrayRelease, CallbackCodec, CallbackScope,
    Codec, CountedArray, Decoder as _, DestroyNotifyKind, Encoder as _, PtrWriter as _, ReadCtx,
    SlotInit, StructCodec, bytes_to_glib_full, keep_lent_originals, lends_javascript_memory,
    read_bytes,
};
use crate::handle::{Access, BorrowScope, Handle};
use crate::host::callback_error::CallbackErrorScope;
use crate::host::error_reporter::ReportErr;
use crate::host::node_env;
use crate::host::panic_handler::guard_ffi_boundary;
use crate::host::release_queue::{self, Owner};
use crate::value::{self, ClosureHandle, External};

#[napi(object, object_from_js = false)]
pub struct DecodedCallback {
    pub function: External<Handle>,
    pub user_data: Either<External<Handle>, Null>,
}

/// The arguments of a call into a JavaScript function, as many as it is given.
pub(crate) struct CallbackArgs(pub(crate) Vec<napi::sys::napi_value>);

impl JsValuesTupleIntoVec for CallbackArgs {
    fn into_vec(self, _env: napi::sys::napi_env) -> napi::Result<Vec<napi::sys::napi_value>> {
        Ok(self.0)
    }
}

/// The memory a C caller lends for the length of one invocation, as the handles the arguments were
/// built over. Dropping it ends every one of those borrows, on the way out of a panic as much as on
/// the way out of a normal return, so nothing reaches that memory once the invocation is over.
struct LentMemory(Vec<Handle>);

impl Drop for LentMemory {
    fn drop(&mut self) {
        for handle in &self.0 {
            handle.invalidate();
        }
    }
}

enum CallbackError {
    Thrown(napi::Error),
    Infrastructure(anyhow::Error),
}

/// The `CallbackFailure` a callback threw for the `GError` of its native caller.
struct CallbackFailure<'e> {
    native_error: *mut glib::ffi::GError,
    thrown: Unknown<'e>,
    on_stored: Option<Function<'e, (), Unknown<'e>>>,
}

/// How many times native code has called a JavaScript callback on this thread.
pub(crate) fn javascript_calls() -> u64 {
    JAVASCRIPT_CALLS.get()
}

fn call_js_function<'e>(
    env: &'e Env,
    callback: &ClosureHandle,
    js_args: &[Unknown<'e>],
) -> Result<Unknown<'e>, CallbackError> {
    JAVASCRIPT_CALLS.set(JAVASCRIPT_CALLS.get().wrapping_add(1));
    let raw_args: Vec<_> = js_args.iter().map(JsValue::raw).collect();
    let function: Function<'_, CallbackArgs, Unknown<'_>> = callback.get(env).map_err(|e| {
        CallbackError::Infrastructure(anyhow::anyhow!("retrieving callback function: {e}"))
    })?;
    function
        .call(CallbackArgs(raw_args))
        .map_err(CallbackError::Thrown)
}

/// What a callback gave its C callers without transferring it, each value under the index of the
/// output argument it was written to, or under `None` when the callback returned it.
type KeptOutputs = RefCell<HashMap<Option<usize>, Stash>>;

/// What a callback stands in for on the C side, which decides how a call it cannot run is named.
#[derive(Clone, Copy, Default)]
pub(crate) enum CallbackRole {
    #[default]
    Callback,
    /// The marshal of a `GClosure`, called with the parameter `GValue`s and the invocation hint.
    ClosureMarshal,
    /// The C callback of a `GClosure` with a generic marshal, called with the emitting instance first.
    ClosureCallback,
    /// A virtual function implementation installed over the one stored in its class.
    Vfunc,
}

/// The signal emission a `GClosure` is called for.
struct Emission {
    emitter: *mut gobject_ffi::GObject,
    /// The invocation hint the closure is called with. A caller outside an emission can pass any
    /// value, so it is only compared.
    hint: *mut c_void,
    closure: *mut gobject_ffi::GClosure,
    is_left_to_parent: Cell<bool>,
}

impl Emission {
    /// Leaves the emission to the handler the closure overrides, unless the closure is a handler
    /// connected to the emitter, which overrides none, or is called outside an emission.
    ///
    /// # Safety
    ///
    /// The emitter and the closure must be live.
    unsafe fn refuse(&self) {
        let hint = unsafe { gobject_ffi::g_signal_get_invocation_hint(self.emitter) };
        if hint.cast() != self.hint {
            return;
        }
        let handler = unsafe {
            gobject_ffi::g_signal_handler_find(
                self.emitter,
                gobject_ffi::G_SIGNAL_MATCH_ID | gobject_ffi::G_SIGNAL_MATCH_CLOSURE,
                (*hint).signal_id,
                0,
                self.closure,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        self.is_left_to_parent.set(handler == 0);
    }
}

thread_local! {
    /// The emission that the closure about to be called on this thread is called for.
    static EMISSION: Cell<*const Emission> = const { Cell::new(std::ptr::null()) };
}

/// Calls `closure` through `marshal` for the emission of `emitter` that `hint` names. The closure
/// refuses an emitter whose JavaScript wrapper was collected, and the call then returns whether the
/// handler that the closure overrides has to run in its place.
pub(crate) fn call_for_emission(
    closure: *mut gobject_ffi::GClosure,
    emitter: *mut gobject_ffi::GObject,
    hint: *mut c_void,
    marshal: impl FnOnce(),
) -> bool {
    let emission = Emission {
        emitter,
        hint,
        closure,
        is_left_to_parent: Cell::new(false),
    };
    EMISSION.set(&raw const emission);
    marshal();
    EMISSION.set(std::ptr::null());

    emission.is_left_to_parent.get()
}

/// The object that emits the signal whose parameters are `values`, or null when `values` is null or
/// the emitter is no `GObject`.
///
/// # Safety
///
/// `values` must be null or point to the initialized parameters of an emission, the emitter first.
pub(crate) unsafe fn emitter_of(values: *const gobject_ffi::GValue) -> *mut gobject_ffi::GObject {
    if values.is_null() {
        return std::ptr::null_mut();
    }
    unsafe {
        if gobject_ffi::g_type_is_a((*values).g_type, gobject_ffi::G_TYPE_OBJECT) == 0 {
            return std::ptr::null_mut();
        }
        gobject_ffi::g_value_peek_pointer(values).cast()
    }
}

/// Positions of the `GClosureMarshal` arguments that name the emission a skipped call belonged to.
const MARSHAL_N_PARAM_VALUES: usize = 2;
const MARSHAL_PARAM_VALUES: usize = 3;
const MARSHAL_INVOCATION_HINT: usize = 4;

pub struct ClosureData {
    js_fn: RefCell<Option<ClosureHandle>>,
    owner: Arc<Owner>,
    /// The C function a skipped call runs in its place, which takes over its arguments: the
    /// implementation a virtual function override overrides, or a callback's fallback function.
    stand_in: Cell<*mut c_void>,
    role: Cell<CallbackRole>,
    warned_skip: AtomicBool,
    pub signature: crate::api::bind::FunctionSignature,
    is_oneshot: bool,
    pub state_ptr: Cell<*mut ClosureState>,
    oneshot_fired: Cell<bool>,
    in_flight: Cell<u32>,
    pending_destroy: Cell<bool>,
    /// The scope that keeps the exception this callback last threw.
    failed_in: Cell<Option<u64>>,
    retained_bytes: RefCell<HashMap<CString, *mut c_char>>,
    retained_containers: RefCell<Vec<Stash>>,
    kept_outputs: KeptOutputs,
    instance_return_quark: OnceCell<glib::Quark>,
}

impl Deref for ClosureData {
    type Target = crate::api::bind::FunctionPlan;

    fn deref(&self) -> &Self::Target {
        &self.signature
    }
}

impl ClosureData {
    #[must_use]
    pub fn new(
        js_fn: ClosureHandle,
        signature: crate::api::bind::FunctionSignature,
        is_oneshot: bool,
    ) -> Self {
        Self {
            js_fn: RefCell::new(Some(js_fn)),
            owner: release_queue::owner(),
            stand_in: Cell::new(std::ptr::null_mut()),
            role: Cell::new(CallbackRole::Callback),
            warned_skip: AtomicBool::new(false),
            signature,
            is_oneshot,
            state_ptr: Cell::new(std::ptr::null_mut()),
            oneshot_fired: Cell::new(false),
            in_flight: Cell::new(0),
            pending_destroy: Cell::new(false),
            failed_in: Cell::new(None),
            retained_bytes: RefCell::new(HashMap::new()),
            retained_containers: RefCell::new(Vec::new()),
            kept_outputs: KeptOutputs::default(),
            instance_return_quark: OnceCell::new(),
        }
    }
}

impl ClosureData {
    pub(crate) fn set_vfunc_parent(&self, parent: *mut c_void) {
        self.role.set(CallbackRole::Vfunc);
        self.stand_in.set(parent);
    }

    /// Makes a skipped call run `function`, which has this callback's signature, in its place.
    pub(crate) fn set_fallback_function(&self, function: *mut c_void) {
        self.stand_in.set(function);
    }

    pub(crate) fn set_role(&self, role: CallbackRole) {
        self.role.set(role);
    }

    fn release_retained(&self) {
        for (_, ptr) in self.retained_bytes.borrow_mut().drain() {
            unsafe { glib::ffi::g_free(ptr.cast()) };
        }
        self.retained_containers.borrow_mut().clear();
        self.kept_outputs.borrow_mut().clear();
    }
}

impl Drop for ClosureData {
    fn drop(&mut self) {
        let _ = LIVE_CALLBACKS.try_with(|callbacks| {
            callbacks
                .borrow_mut()
                .remove(&(std::ptr::from_ref(self) as usize));
        });
        self.release_retained();
    }
}

impl std::fmt::Debug for ClosureData {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ClosureData")
            .field("arg_codecs", &self.arg_codecs)
            .field("return_codec", &self.return_codec)
            .field("user_data_index", &self.user_data_index)
            .field("is_oneshot", &self.is_oneshot)
            .finish_non_exhaustive()
    }
}

pub struct ClosureState {
    closure: std::mem::ManuallyDrop<libffi::Closure<'static>>,
    pub code_ptr: *mut c_void,
    data: Rc<ClosureData>,
    holds: Cell<u32>,
}

impl std::fmt::Debug for ClosureState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ClosureState")
            .field("code_ptr", &self.code_ptr)
            .finish_non_exhaustive()
    }
}

impl Drop for ClosureState {
    fn drop(&mut self) {
        unsafe { std::mem::ManuallyDrop::drop(&mut self.closure) };
    }
}

thread_local! {
    static LIVE_CALLBACKS: RefCell<HashMap<usize, Weak<ClosureData>>> = RefCell::new(HashMap::new());
    static IMMORTAL_CLOSURES: RefCell<Vec<*mut ClosureState>> = const { RefCell::new(Vec::new()) };
    static JAVASCRIPT_CALLS: Cell<u64> = const { Cell::new(0) };
}

impl ClosureState {
    #[must_use]
    pub fn data_ref(&self) -> &ClosureData {
        &self.data
    }

    /// Records a closure the caller has no way to release, so that it stays reachable for the
    /// life of the process instead of being orphaned. A callback whose C side keeps the function
    /// pointer without returning anything that identifies the closure, as with a `forever` scope or
    /// a `notified` scope whose destroy notify receives no user data, can never be freed.
    pub(crate) fn retain_forever(state: *mut Self) {
        if state.is_null() {
            return;
        }
        IMMORTAL_CLOSURES.with_borrow_mut(|closures| closures.push(state));
    }

    pub fn new(data: ClosureData) -> Self {
        let data = Rc::new(data);
        let data_ptr = Rc::as_ptr(&data);
        LIVE_CALLBACKS.with_borrow_mut(|callbacks| {
            callbacks.insert(data_ptr as usize, Rc::downgrade(&data));
        });
        let data_ref: &'static ClosureData = unsafe { &*data_ptr };

        let closure = libffi::Closure::new(data_ref.cif.clone(), closure_entry, data_ref);
        let code_ptr = *closure.code_ptr() as *mut c_void;

        Self {
            closure: std::mem::ManuallyDrop::new(closure),
            code_ptr,
            data,
            holds: Cell::new(1),
        }
    }

    pub(crate) fn hold(&self) {
        self.holds.set(self.holds.get() + 1);
    }

    pub(crate) unsafe fn release(state: *mut Self) {
        if state.is_null() {
            return;
        }
        let holds = unsafe { (*state).holds.get() }.saturating_sub(1);
        if holds == 0 && unsafe { (*state).data_ref() }.defer_destroy() {
            return;
        }
        unsafe { (*state).holds.set(holds) };
        if holds == 0 {
            drop(unsafe { Box::from_raw(state) });
        }
    }

    #[must_use]
    pub fn boxed(
        js_fn: ClosureHandle,
        signature: crate::api::bind::FunctionSignature,
        is_oneshot: bool,
    ) -> Box<Self> {
        let data = ClosureData::new(js_fn, signature, is_oneshot);
        Box::new(Self::new(data))
    }
}

impl ClosureState {
    /// # Safety
    ///
    /// `user_data` must be a pointer obtained from `Box::into_raw` on a `Box<ClosureState>` (which
    /// is what `ClosureState::boxed` produces) and must still be live. This drops the hold the
    /// callee was given, freeing the box along with the `ClosureData` and the libffi closure it
    /// owns once no other hold is left, so the caller must not use `user_data`, the closure's code
    /// pointer, or any trampoline installed from it afterwards, and must invoke this at most once
    /// per pointer. Invoking it from inside the callback itself is allowed: the release is then
    /// deferred until the invocation returns. When called off the thread the Node environment was
    /// installed on, the release is deferred onto that thread, so the pointer must stay valid until
    /// it runs.
    pub unsafe extern "C" fn destroy(user_data: *mut c_void) {
        guard_ffi_boundary("callback destroy notify", || {
            let state_ptr = user_data.cast::<Self>();
            if state_ptr.is_null() {
                return;
            }
            let owner = Arc::clone(&unsafe { (*state_ptr).data_ref() }.owner);
            if owner.is_current_thread() {
                if !unsafe { (*state_ptr).data_ref() }.defer_destroy() {
                    unsafe { Self::release(state_ptr) };
                }
                return;
            }
            let state_address = state_ptr as usize;
            owner.invoke("callback destroy notify", move || {
                let state_ptr = state_address as *mut Self;
                if !unsafe { (*state_ptr).data_ref() }.defer_destroy() {
                    unsafe { Self::release(state_ptr) };
                }
            });
        });
    }

    /// The same release as [`ClosureState::destroy`], with the signature of a `GClosureNotify`,
    /// `void (*) (gpointer data, GClosure *closure)`, for the notifier slots `g_cclosure_new`,
    /// `g_closure_add_finalize_notifier` and `g_closure_add_invalidate_notifier` type that way.
    ///
    /// # Safety
    ///
    /// `user_data` must meet every requirement [`ClosureState::destroy`] states, and this forwards to
    /// it unchanged, so the in-flight and off-thread deferrals hold exactly as documented there.
    /// `closure` is the `GClosure` being finalized; it is never read, so any value is accepted.
    pub unsafe extern "C" fn destroy_as_closure_notify(
        user_data: *mut c_void,
        _closure: *mut c_void,
    ) {
        unsafe { Self::destroy(user_data) };
    }
}

struct ClosureArgs<'e> {
    js_args: Vec<Unknown<'e>>,
    ref_slots: Vec<RefSlot<'e>>,
}

struct RefSlot<'e> {
    index: usize,
    obj: Unknown<'e>,
    inner_ptr: *mut c_void,
    inner_codec: &'e Codec,
    init: SlotInit,
    array_extent: Option<usize>,
}

/// The arguments beside the one being read, as the sizing path consumes them: the stash each libffi
/// slot holds together with the codec that describes it, so a length-bounded array can find the
/// element count the C caller passed alongside it.
struct SiblingArgs<'a> {
    stashes: &'a [Stash],
    codecs: &'a [Codec],
}

/// What a callback's C caller transfers with one argument: reading the argument takes it over,
/// and a call that never reads it releases it.
#[derive(Debug)]
enum Handover {
    /// A value passed with `transfer full`.
    Value(crate::ffi::ReleaseKind),
    /// An array passed with `transfer full` or `transfer container`.
    Array(ArrayCodec, ArrayRelease),
    /// A callback passed with the destroy notify that frees its user data.
    DestroyNotify { has_user_data: bool },
    /// A value passed with `transfer full` whose release could not be resolved, which reading it
    /// would fail on too.
    Unresolved(anyhow::Error),
}

/// An argument whose value a callback's C caller transfers, with the libffi slot it starts at.
#[derive(Debug)]
pub(crate) struct HandedArg {
    slot: usize,
    handover: Handover,
}

impl HandedArg {
    /// Resolves what the C caller of a callback with this plan's signature transfers with its
    /// arguments, other than the argument a skipped call returns, whose ownership goes with the
    /// result. It runs on the thread that owns the callback, so that the thread that skips a call
    /// can release what the call was passed without resolving anything itself.
    pub(crate) fn resolve(plan: &crate::api::bind::FunctionPlan) -> Vec<Self> {
        let mut handed = Vec::new();
        let mut slot = 0usize;
        for (index, codec) in plan.arg_codecs.iter().enumerate() {
            let arg_slot = slot;
            slot += ffi_slot_count(codec);
            if [plan.user_data_index, plan.fallback_arg_index].contains(&Some(index)) {
                continue;
            }
            let handover = match codec {
                Codec::Callback(callback) => (callback.scope == CallbackScope::Notified
                    && callback.has_destroy
                    && callback.destroy_kind == DestroyNotifyKind::DestroyNotify)
                    .then_some(Handover::DestroyNotify {
                        has_user_data: callback.has_user_data,
                    }),
                Codec::Ref(_) => None,
                _ if codec.transfer().is_borrowed() => None,
                Codec::Array(array) => Some(
                    array
                        .owned_release_plan()
                        .map_or_else(Handover::Unresolved, |release| {
                            Handover::Array(array.clone(), release)
                        }),
                ),
                Codec::HashTable(_) => {
                    Some(Handover::Value(crate::ffi::ReleaseKind::HashTableUnref))
                }
                codec => codec.owned_release().map_or_else(
                    |error| Some(Handover::Unresolved(error)),
                    |release| release.map(Handover::Value),
                ),
            };
            handed.extend(handover.map(|handover| Self {
                slot: arg_slot,
                handover,
            }));
        }
        handed
    }

    /// Releases what the C caller transferred with this argument, for a call that never read it.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array, in logical order, of the invocation being skipped.
    unsafe fn release(
        &self,
        args: &[*const c_void],
        siblings: &SiblingArgs<'_>,
    ) -> anyhow::Result<()> {
        // SAFETY: each slot of a pointer-sized argument holds one pointer word.
        let read = |offset: usize| unsafe {
            args[self.slot + offset]
                .cast::<*mut c_void>()
                .read_unaligned()
        };
        let value = read(0);
        if value.is_null() {
            return Ok(());
        }
        match &self.handover {
            Handover::Value(release) => drop(crate::ffi::PendingTransfer::new(value, *release)),
            Handover::Array(array, release) => array.release_owned(
                value,
                *release,
                array.replacement_extent(siblings.stashes, siblings.codecs)?,
            ),
            Handover::Unresolved(error) => {
                anyhow::bail!("an argument transferred to a skipped call: {error:#}")
            }
            Handover::DestroyNotify { has_user_data } => {
                let destroy = read(1 + usize::from(*has_user_data));
                if !destroy.is_null() {
                    let user_data = if *has_user_data {
                        read(1)
                    } else {
                        std::ptr::null_mut()
                    };
                    // SAFETY: the C caller passes a `GDestroyNotify` for this callback's user
                    // data, which whoever receives the callback calls once.
                    unsafe {
                        std::mem::transmute::<*mut c_void, crate::handle::BoxedFreeFn>(destroy)(
                            user_data,
                        );
                    }
                }
            }
        }
        Ok(())
    }
}

/// Storage that a callback's C caller provides for one of its outputs: the libffi slot that holds its
/// address, and its size in bytes.
#[derive(Debug, Clone, Copy)]
pub(crate) struct OutputStorage {
    slot: usize,
    size: usize,
}

impl OutputStorage {
    /// The storage of the outputs that the callback writes through a reference.
    pub(crate) fn references(arg_codecs: &[Codec]) -> Vec<Self> {
        Self::collect(arg_codecs, |codec| match codec {
            Codec::Ref(reference) if !reference.is_inout() => reference.inner_codec().field_size(),
            _ => None,
        })
    }

    /// The storage of the records that the callback fills.
    pub(crate) fn records(arg_codecs: &[Codec]) -> Vec<Self> {
        Self::collect(arg_codecs, Codec::filled_size)
    }

    fn collect(arg_codecs: &[Codec], size: impl Fn(&Codec) -> Option<usize>) -> Vec<Self> {
        let mut slot = 0usize;
        arg_codecs
            .iter()
            .filter_map(|codec| {
                let arg_slot = slot;
                slot += ffi_slot_count(codec);
                size(codec).map(|size| Self {
                    slot: arg_slot,
                    size,
                })
            })
            .collect()
    }

    /// Fills the storage with zeros, which read as null pointers.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array, in logical order, of a call that is running.
    unsafe fn clear(self, args: *const *const c_void) {
        // SAFETY: the slot of an output argument holds null or the address of storage that the C
        // caller provides for a value of this size.
        unsafe {
            let target = (*args.add(self.slot)).cast::<*mut u8>().read_unaligned();
            if !target.is_null() {
                target.write_bytes(0, self.size);
            }
        }
    }
}

struct InFlightGuard<'a>(&'a ClosureData);

impl<'a> InFlightGuard<'a> {
    fn enter(data: &'a ClosureData) -> Self {
        data.in_flight.set(data.in_flight.get() + 1);
        Self(data)
    }
}

impl Drop for InFlightGuard<'_> {
    fn drop(&mut self) {
        self.0
            .in_flight
            .set(self.0.in_flight.get().saturating_sub(1));
    }
}

impl ClosureData {
    fn defer_destroy(&self) -> bool {
        if self.in_flight.get() == 0 {
            return false;
        }
        self.pending_destroy.set(true);
        true
    }

    fn release_after_call(&self, oneshot: Option<*mut ClosureState>) -> Option<*mut ClosureState> {
        if self.in_flight.get() != 0 {
            return oneshot;
        }
        if !self.pending_destroy.replace(false) || oneshot.is_some() {
            return oneshot;
        }
        let ptr = self.state_ptr.get();

        (!ptr.is_null()).then_some(ptr)
    }

    /// Drops a one-shot callback that has not run: releases its JavaScript function, with what
    /// that function captures, and what the closure retains for C. The native record stays, so
    /// that C can still call it, and such a call runs no JavaScript. Returns whether the callback
    /// had not run.
    pub(crate) fn drop_unrun_oneshot(&self) -> bool {
        if self.take_oneshot_state().is_none() {
            return false;
        }
        self.js_fn.borrow_mut().take();
        self.release_retained();
        LIVE_CALLBACKS.with_borrow_mut(|callbacks| {
            callbacks.remove(&(std::ptr::from_ref(self) as usize));
        });
        true
    }

    fn take_oneshot_state(&self) -> Option<*mut ClosureState> {
        if !self.is_oneshot || self.oneshot_fired.replace(true) {
            return None;
        }
        let ptr = self.state_ptr.get();

        (!ptr.is_null()).then_some(ptr)
    }

    fn total_ffi_slots(&self) -> usize {
        self.arg_codecs.iter().map(ffi_slot_count).sum()
    }

    unsafe fn sibling_stashes(&self, args: *const *const c_void) -> Vec<Stash> {
        let mut slot = 0usize;

        self.arg_codecs
            .iter()
            .map(|codec| {
                let arg_ptr = unsafe { *args.add(slot) };
                slot += ffi_slot_count(codec);
                match codec {
                    Codec::Integer(kind) => {
                        kind.to_stash(unsafe { kind.read_ptr(arg_ptr.cast::<u8>()) })
                    }
                    Codec::BigInt(kind) => unsafe { kind.read_stash(arg_ptr.cast::<u8>()) },
                    // A C caller passes an out or inout element count as a pointer to the count.
                    // The address is the sibling a length-bounded array reads its extent from, the
                    // same shape `Stash::Ptr` has in the outgoing direction.
                    Codec::Ref(ref_codec)
                        if matches!(
                            ref_codec.inner_codec(),
                            Codec::Integer(_) | Codec::BigInt(_)
                        ) =>
                    {
                        Stash::Ptr(unsafe { arg_ptr.cast::<*mut c_void>().read_unaligned() })
                    }
                    _ => Stash::Void,
                }
            })
            .collect()
    }

    unsafe fn read_arg<'e>(
        env: &'e Env,
        codec: &'e Codec,
        arg_ptr: *const c_void,
        siblings: &SiblingArgs<'_>,
    ) -> anyhow::Result<Unknown<'e>> {
        if !matches!(codec, Codec::Array(_) | Codec::Bytes(_)) {
            return unsafe {
                codec.read(
                    env,
                    ReadCtx::slot(arg_ptr, "callback arg")
                        .with_transfer(codec.transfer())
                        .lent(),
                )
            };
        }
        let value_ptr = unsafe { arg_ptr.cast::<*mut c_void>().read_unaligned() };

        codec.decode_with_context(
            env,
            &Stash::Ptr(value_ptr),
            siblings.stashes,
            siblings.codecs,
        )
    }

    unsafe fn read_ref_arg<'e>(
        env: &'e Env,
        index: usize,
        ref_codec: &'e crate::ffi::codec::RefCodec,
        arg_ptr: *const c_void,
        siblings: &SiblingArgs<'_>,
    ) -> anyhow::Result<RefSlot<'e>> {
        let inner_ptr = unsafe { arg_ptr.cast::<*mut c_void>().read_unaligned() };
        let is_seeded = ref_codec.is_inout();
        let array_extent = if is_seeded
            && !inner_ptr.is_null()
            && let Codec::Array(array) = ref_codec.inner_codec()
            && !unsafe { inner_ptr.cast::<*mut c_void>().read_unaligned() }.is_null()
        {
            array.replacement_extent(siblings.stashes, siblings.codecs)?
        } else {
            None
        };
        let seed = if is_seeded {
            seed_ref(env, inner_ptr, ref_codec.inner_codec(), siblings)?
        } else {
            value::js_null(env)?
        };

        let obj = if inner_ptr.is_null() {
            value::js_null(env)?
        } else {
            let mut cell = Object::new(env)?;
            cell.define_properties(&[Property::new()
                .with_utf8_name("value")?
                .with_value(&seed)
                .with_property_attributes(
                    PropertyAttributes::Writable
                        | PropertyAttributes::Enumerable
                        | PropertyAttributes::Configurable,
                )])?;
            (&cell).into_unknown(env)?
        };
        Ok(RefSlot {
            index,
            obj,
            inner_ptr,
            inner_codec: ref_codec.inner_codec(),
            array_extent,
            init: if ref_codec.is_inout() {
                SlotInit::Initialized
            } else {
                SlotInit::Uninitialized
            },
        })
    }

    unsafe fn read_args<'e>(
        &'e self,
        env: &'e Env,
        args: *const *const c_void,
    ) -> anyhow::Result<ClosureArgs<'e>> {
        let mut js_args = Vec::with_capacity(self.arg_codecs.len());
        let mut ref_slots: Vec<RefSlot<'e>> = Vec::new();
        let stashes = unsafe { self.sibling_stashes(args) };
        let siblings = SiblingArgs {
            stashes: &stashes,
            codecs: &self.arg_codecs,
        };
        let mut slot_index = 0usize;

        for (i, codec) in self.arg_codecs.iter().enumerate() {
            let arg_slot = slot_index;
            slot_index += ffi_slot_count(codec);

            if self.user_data_index == Some(i) {
                continue;
            }

            if let Codec::Callback(callback_codec) = codec {
                let val = unsafe { read_callback_arg(env, callback_codec, args, arg_slot) }
                    .map_err(|e| e.context(format!("callback: failed to read arg {i}")))?;
                js_args.push(val);
                continue;
            }

            let arg_ptr = unsafe { *args.add(arg_slot) };
            if let Codec::Ref(ref_codec) = codec {
                if ref_codec.inner_codec().is_scalar() {
                    let ptr = unsafe { arg_ptr.cast::<*mut c_void>().read_unaligned() };
                    let value = if ptr.is_null() {
                        value::js_null(env)?
                    } else {
                        let size = ref_codec.inner_codec().field_size().ok_or_else(|| {
                            anyhow::anyhow!("The reference has no declared storage size")
                        })?;
                        value::handle_to_unknown(
                            env,
                            Handle::from_glib_borrow(ptr)
                                .with_allocated_bytes(size)
                                .with_access(Access::Writable),
                        )?
                    };
                    js_args.push(value);
                    continue;
                }
                let slot = unsafe { Self::read_ref_arg(env, i, ref_codec, arg_ptr, &siblings) }
                    .map_err(|e| e.context(format!("callback: failed to read arg {i}")))?;
                js_args.push(slot.obj);
                ref_slots.push(slot);
                continue;
            }
            let val = unsafe { Self::read_arg(env, codec, arg_ptr, &siblings) }
                .map_err(|e| e.context(format!("callback: failed to read arg {i}")))?;
            js_args.push(val);
        }

        Ok(ClosureArgs { js_args, ref_slots })
    }

    unsafe fn handle_call(
        &self,
        args: *const *const c_void,
        result: *mut c_void,
    ) -> Option<*mut ClosureState> {
        let oneshot = {
            let _guard = InFlightGuard::enter(self);
            unsafe { self.dispatch(args, result) }
        };

        self.release_after_call(oneshot)
    }

    unsafe fn dispatch(
        &self,
        args: *const *const c_void,
        result: *mut c_void,
    ) -> Option<*mut ClosureState> {
        let _leases = crate::handle::LeaseScope::open();
        let env = node_env::env();

        let capture_result = !matches!(self.return_codec, Codec::Void(_));

        let state_ptr = self.take_oneshot_state();

        // SAFETY: `args` is the argument array of the invocation being dispatched.
        unsafe { self.clear_references(args) };
        let _text = value::text::TextFrame::open();
        let scope = BorrowScope::open();
        let read = unsafe { self.read_args(&env, args) };
        let _lent = LentMemory(scope.close());

        let keeping = CallbackErrorScope::keeping();
        if keeping.is_some() && keeping == self.failed_in.get() {
            // SAFETY: as above.
            unsafe { self.fail(&env, args, result) };
            return state_ptr;
        }

        let outcome: Result<(), CallbackError> = (|| {
            let ClosureArgs { js_args, ref_slots } = read.map_err(CallbackError::Infrastructure)?;
            let js_fn = self.js_fn.borrow();
            let js_fn = js_fn.as_ref().ok_or_else(|| {
                CallbackError::Infrastructure(anyhow::anyhow!("callback environment has ended"))
            })?;
            let return_value = call_js_function(&env, js_fn, &js_args)?;
            if capture_result {
                self.check_result(env, return_value)?;
            }
            let ret = if capture_result {
                Ok(return_value)
            } else {
                Ok(value::js_undefined(&env)
                    .map_err(|e| CallbackError::Infrastructure(e.into()))?)
            };
            let mut written = Vec::new();
            // SAFETY: as above.
            let returned = unsafe { self.flush_refs(&env, args, &ref_slots, &mut written) }
                .and_then(|()| {
                    // SAFETY: as above.
                    unsafe { self.write_return(&env, args, result, &ret) }
                        .map_err(|error| self.rejected_result(env, error))
                });
            if let Ok(Some(extent)) = returned {
                written.push((CountedArray::Return, extent));
            }
            if self.is_return_required
                && returned.is_ok()
                && matches!(self.return_codec, Codec::Object(_))
            {
                // SAFETY: as above, and the result was just written for the C caller.
                unsafe { self.keep_returned_object(args, result) };
            }
            // SAFETY: as above.
            unsafe { self.write_counts(args, &written) }.map_err(CallbackError::Infrastructure)?;
            returned.map(drop)
        })();

        // SAFETY: as above, and a call that succeeded has written its result.
        unsafe {
            match outcome {
                Ok(()) => self.explain_failure(args, result.cast()),
                Err(error) => {
                    self.deliver_thrown(&env, self.thrown_error(error), args);
                    self.fail(&env, args, result);
                }
            }
        }

        state_ptr
    }

    fn thrown_error(&self, error: CallbackError) -> napi::Error {
        match error {
            CallbackError::Thrown(error) => error,
            CallbackError::Infrastructure(error) => napi::Error::new(
                Status::GenericFailure,
                format!("callback: {error:#} (return type: {})", self.return_codec),
            ),
        }
    }

    /// Gives the C caller an error when the callback returned a failure without throwing.
    ///
    /// # Safety
    ///
    /// As for [`Self::report_failure`], and `result` must hold what the call returned.
    unsafe fn explain_failure(&self, args: *const *const c_void, result: *const u64) {
        // SAFETY: the caller passes the argument array and the return word of a running call.
        unsafe {
            if self.failure_return == Some(result.read()) {
                self.ensure_error(args, "failed without throwing an error");
            }
        }
    }

    /// Empties the outputs that the callback writes through a reference, so that one it does not
    /// write reads as zero or null.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array, in logical order, of a call that is running.
    unsafe fn clear_references(&self, args: *const *const c_void) {
        for storage in &self.reference_outputs {
            // SAFETY: the caller passes the argument array of a running call.
            unsafe { storage.clear(args) };
        }
    }

    /// Leaves the C caller what it receives from a call that did not succeed: empty records, and
    /// from a callback that can fail also an error and the result that reports one.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array, in logical order, of a call that is running, and
    /// `result` its return word.
    unsafe fn report_failure(&self, args: *const *const c_void, result: *mut u64) {
        for storage in &self.record_outputs {
            // SAFETY: the caller passes the argument array of a running call.
            unsafe { storage.clear(args) };
        }
        if let Some(word) = self.error_return {
            // SAFETY: an integer result is a full `u64` word, as `closure_entry` writes it.
            unsafe { result.write(word) };
        }
        // SAFETY: the caller passes the argument array of a running call.
        unsafe { self.ensure_error(args, "did not return a result") };
    }

    /// Gives the C caller of a callback that can fail an error, unless it takes none or has one.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array, in logical order, of a call that is running.
    unsafe fn ensure_error(&self, args: *const *const c_void, reason: &str) {
        if !self.can_throw {
            return;
        }
        // SAFETY: the last argument of a callback that can fail is null or the address of a
        // `GError` pointer, which is null until an error is set.
        unsafe {
            let error_out = self.error_slot(args);
            if !error_out.is_null() && (*error_out).is_null() {
                let message = format!("{} {reason}", self.label);
                *error_out = glib::ffi::g_error_new_literal(
                    glib::Quark::from_str("gtkx-js-error-quark").into_glib(),
                    0,
                    message.to_glib_none().0,
                );
            }
        }
    }

    unsafe fn error_slot(&self, args: *const *const c_void) -> *mut *mut glib::ffi::GError {
        unsafe {
            (*args.add(self.total_ffi_slots()))
                .cast::<*mut *mut glib::ffi::GError>()
                .read_unaligned()
        }
    }

    /// Gives the C caller what [`Self::required_return`] describes, or else a zero result, and what
    /// [`Self::report_failure`] adds to it.
    ///
    /// # Safety
    ///
    /// As for [`Self::report_failure`].
    unsafe fn fail(&self, env: &Env, args: *const *const c_void, result: *mut c_void) {
        // SAFETY: the caller passes the argument array and the return word of a running call.
        unsafe {
            let _ = self.write_return(env, args, result, &Err(()));
            self.report_failure(args, result.cast());
            if let Some(word) = self.required_return(args) {
                result.cast::<u64>().write(word);
            }
        }
    }

    /// Refuses a value the callback returned that its native caller cannot take, such as an
    /// instance of another type or a handle that refers to nothing, or an array holding one,
    /// before anything is written for that caller.
    fn check_result(&self, env: Env, value: Unknown<'_>) -> Result<(), CallbackError> {
        match &self.return_codec {
            Codec::Array(array) => array.check_handle_items(value),
            codec if codec.holds_handles() => codec
                .checked_handle_ptr(value, "callback result", |_| Ok(()))
                .map(drop),
            _ => Ok(()),
        }
        .map_err(|error| self.rejected_result(env, error))
    }

    /// Turns a value the callback returned or wrote to an output argument that its native caller
    /// cannot take into the exception the callback would have thrown, identifying the callback, so the
    /// caller receives what a callback that throws leaves it. Any other failure stays a failure of
    /// the call itself.
    fn rejected_result(&self, env: Env, error: anyhow::Error) -> CallbackError {
        let message = format!(
            "{} returned a value its native caller cannot take: {error:#}",
            self.label
        );
        let rejection = napi::Error::new(Status::InvalidArg, message);
        let thrown = if error.downcast_ref::<ArgumentTypeError>().is_some() {
            JsTypeError::from(rejection).into_unknown(env)
        } else if error.downcast_ref::<ArgumentRangeError>().is_some() {
            JsRangeError::from(rejection).into_unknown(env)
        } else {
            return CallbackError::Infrastructure(error.context("failed to write a result"));
        };

        CallbackError::Thrown(napi::Error::from_unknown_without_coercion(thrown))
    }

    /// Passes the exception on to JavaScript, unless the callback can report it to its C caller. A
    /// callback whose exception waits for the running call to return is not called again before.
    unsafe fn deliver_thrown(&self, env: &Env, error: napi::Error, args: *const *const c_void) {
        let Err(error) = (unsafe { self.store_error(env, error, args) }) else {
            return;
        };
        self.failed_in.set(CallbackErrorScope::keeping());
        // SAFETY: the caller passes the argument array of the invocation being handled.
        let subject =
            unsafe { self.describe_call(std::slice::from_raw_parts(args, self.native_arg_count)) };
        CallbackErrorScope::deliver_thrown(*env, error, &subject);
    }

    /// Stores the `GError` that the runtime made for the exception where the C caller of a callback
    /// that can fail reads it, or returns the exception that JavaScript has to receive instead.
    unsafe fn store_error(
        &self,
        env: &Env,
        error: napi::Error,
        args: *const *const c_void,
    ) -> Result<(), napi::Error> {
        if !self.can_throw {
            return Err(error);
        }
        let thrown = error.into_unknown(env)?;
        let Some(failure) = callback_failure(env, thrown)
            .map_err(|error| napi::Error::new(Status::InvalidArg, error.to_string()))?
        else {
            return Err(napi::Error::from_unknown_without_coercion(thrown));
        };
        // SAFETY: the caller passes the argument array of the invocation being handled.
        let error_out = unsafe { self.error_slot(args) };

        if error_out.is_null() || !unsafe { *error_out }.is_null() {
            return Err(napi::Error::from_unknown_without_coercion(failure.thrown));
        }

        unsafe { *error_out = glib::ffi::g_error_copy(failure.native_error) };

        match failure.on_stored {
            Some(on_stored) => on_stored.call(()).map(drop),
            None => Ok(()),
        }
    }

    /// Writes the callback's result into `result`, and returns the number of elements of an
    /// array it wrote there, or the error that kept a returned container from being encoded.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array of the invocation this closure is handling, and
    /// `result` its return word.
    unsafe fn write_return(
        &self,
        env: &Env,
        args: *const *const c_void,
        result: *mut c_void,
        value: &Result<Unknown<'_>, ()>,
    ) -> anyhow::Result<Option<usize>> {
        if let Codec::Bytes(bytes_codec) = &self.return_codec
            && bytes_codec.ownership.is_borrowed()
        {
            self.write_retained_bytes_return(result, value);
            return Ok(None);
        }
        // SAFETY: `result` is the return word of the invocation being handled, as for this function.
        let slot = unsafe { crate::ffi::Slot::new(result) };
        if is_borrowed_container(&self.return_codec)
            && let Ok(value) = value
        {
            // SAFETY: as for this function, and `slot` is the return word.
            return unsafe {
                self.write_kept_container(env, args, None, &self.return_codec, slot, *value)
            };
        }
        if let Codec::Array(array) = &self.return_codec {
            return array.write_counted_return(*env, slot, value);
        }
        self.return_codec.write_return_to_ptr(env, slot, value)?;
        Ok(None)
    }

    /// Writes the element count of each array the callback returned or wrote back into the
    /// output argument that holds it, so that the C caller reads no further than the array goes.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array of the invocation this closure is handling.
    unsafe fn write_counts(
        &self,
        args: *const *const c_void,
        written: &[(CountedArray, usize)],
    ) -> anyhow::Result<()> {
        for count in &self.callback_counts {
            let Some(extent) = count.written_extent(written) else {
                continue;
            };
            let Some(Codec::Ref(reference)) = self.arg_codecs.get(count.length_index) else {
                continue;
            };
            let slot: usize = self.arg_codecs[..count.length_index]
                .iter()
                .map(ffi_slot_count)
                .sum();
            // SAFETY: the C caller passes one libffi slot per argument the codecs describe, and
            // the slot of an output argument holds the address to write it to.
            let target = unsafe { (*args.add(slot)).cast::<*mut c_void>().read_unaligned() };
            if !target.is_null() {
                // SAFETY: an output count points at storage of its declared integer type.
                unsafe {
                    reference
                        .inner_codec()
                        .count_stash(extent)?
                        .write_scalar_to_ptr(target)?;
                }
            }
        }
        Ok(())
    }

    pub fn retain_container(&self, stash: Stash) {
        self.retained_containers.borrow_mut().push(stash);
    }

    /// Writes each output argument the callback set, and adds the number of elements of each array
    /// it wrote to `written`.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array of the invocation this closure is handling.
    unsafe fn flush_refs(
        &self,
        env: &Env,
        args: *const *const c_void,
        ref_slots: &[RefSlot<'_>],
        written: &mut Vec<(CountedArray, usize)>,
    ) -> Result<(), CallbackError> {
        for slot in ref_slots {
            if slot.inner_ptr.is_null() {
                continue;
            }
            let cell = Object::from_raw(env.raw(), slot.obj.raw());
            let new_value = cell
                .get_named_property::<Unknown<'_>>("value")
                .map_err(|error| CallbackError::Infrastructure(error.into()))?;
            let target = unsafe { crate::ffi::Slot::new(slot.inner_ptr) };
            let output = match slot.inner_codec {
                codec if is_borrowed_container(codec) => {
                    let index = Some(slot.index);
                    // SAFETY: as for this function, and `target` is the output argument at `index`.
                    unsafe { self.write_kept_container(env, args, index, codec, target, new_value) }
                        .map(|extent| (None, extent))
                }
                Codec::Bytes(bytes) if bytes.ownership.is_borrowed() => {
                    self.intern_bytes(new_value).map(|ptr| {
                        // SAFETY: the slot is the C caller's output argument, which takes a pointer.
                        unsafe { target.store(ptr.cast()) };
                        (None, None)
                    })
                }
                Codec::Array(array) => array
                    .write_value_with_extent(*env, target, new_value, slot.init, slot.array_extent)
                    .map(|(transfer, extent)| (transfer, Some(extent))),
                Codec::Struct(_) if slot.init.is_initialized() => {
                    StructCodec::write_lent_back(target, new_value).map(|()| (None, None))
                }
                codec => codec
                    .write_value_to_ptr(env, target, new_value, slot.init)
                    .map(|transfer| (transfer, None)),
            };
            let (transfer, extent) = output.map_err(|error| self.rejected_result(*env, error))?;
            written.extend(extent.map(|extent| (CountedArray::Argument(slot.index), extent)));
            if let Some(transfer) = transfer {
                // SAFETY: as for this function.
                unsafe { self.keep_output(args, Some(slot.index), transfer.into_stash()) }
                    .map_err(CallbackError::Infrastructure)?;
            }
        }

        Ok(())
    }

    /// Writes a container that the callback keeps alive into `slot`, and returns the number of
    /// elements of an array it wrote, or the error that kept the container from being encoded.
    /// `output` is the index of the argument that holds the slot, or `None` for the result.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array of the invocation this closure is handling, and
    /// `slot` the location that its C caller reads `output` from.
    unsafe fn write_kept_container(
        &self,
        env: &Env,
        args: *const *const c_void,
        output: Option<usize>,
        codec: &Codec,
        slot: crate::ffi::Slot,
        value: Unknown<'_>,
    ) -> anyhow::Result<Option<usize>> {
        let (stash, extent) = if let Codec::Array(array) = codec {
            let (stash, extent) = array.encode_owned_counted(*env, value)?;
            (stash, Some(extent))
        } else {
            (codec.encode_owned(env, value)?, None)
        };
        // SAFETY: as for this function.
        let container = unsafe { self.keep_output(args, output, stash) }?;
        // SAFETY: as for this function, and the output is a pointer, which the caller does not own.
        unsafe { slot.store(container) };
        Ok(extent)
    }

    /// Keeps the storage of an output for as long as its C caller can read it, and returns the
    /// pointer to give the caller. What a vfunc gives without transferring it belongs to the
    /// instance it was called on, so its storage stays on that instance until the vfunc gives other
    /// values there or the instance is finalized; another callback's storage stays until it gives
    /// other values or is freed. A container that holds the values kept already is given as the
    /// kept storage, which an earlier caller may still be reading.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array of the invocation this closure is handling.
    unsafe fn keep_output(
        &self,
        args: *const *const c_void,
        output: Option<usize>,
        stash: Stash,
    ) -> anyhow::Result<*mut c_void> {
        if !matches!(self.role.get(), CallbackRole::Vfunc) {
            return keep_changed_output(&self.kept_outputs, output, stash);
        }
        // SAFETY: the caller passes the argument array of a vfunc that is running.
        let kept = unsafe { self.instance_return(args) };
        keep_changed_output(&kept.outputs, output, stash)
    }

    /// Remembers the object a vfunc returned on its instance, without keeping it alive.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array of the vfunc invocation this closure is handling,
    /// and `result` its return word, which holds null or a live object.
    unsafe fn keep_returned_object(&self, args: *const *const c_void, result: *const c_void) {
        // SAFETY: as for this function.
        unsafe {
            let returned = result.cast::<*mut gobject_ffi::GObject>().read_unaligned();
            let object: Option<glib::Object> = from_glib_none(returned);
            self.instance_return(args).object.set(object.as_ref());
        }
    }

    /// What a call that gives no result returns to a C caller that reads it without checking for
    /// null, as the return word that transfers it: the object this vfunc last returned on the
    /// instance, if it still exists, or an empty `GBytes`.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array of the invocation this closure is handling.
    unsafe fn required_return(&self, args: *const *const c_void) -> Option<u64> {
        if !self.is_return_required {
            return None;
        }
        if matches!(self.return_codec, Codec::Boxed(_)) {
            let bytes: *mut glib::ffi::GBytes = glib::Bytes::from_static(&[]).into_glib_ptr();
            return Some(bytes as u64);
        }
        if !self.owner.is_current_thread() {
            return None;
        }
        // SAFETY: `prepare` accepts a required object only from a callback whose first argument is
        // an object, and only a vfunc is given one.
        let object = unsafe { self.instance_return(args) }.object.upgrade()?;
        let object: *mut gobject_ffi::GObject = object.into_glib_ptr();
        Some(object as u64)
    }

    /// What this vfunc last gave its C callers on the instance it is called on.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array of a call of this vfunc on the owning thread.
    unsafe fn instance_return(&self, args: *const *const c_void) -> &InstanceReturn {
        // SAFETY: the first argument of a vfunc is its instance, an object of the class it was
        // installed in, which derives from GObject.
        let instance = unsafe { (*args).cast::<*mut gobject_ffi::GObject>().read_unaligned() };
        let quark = self
            .instance_return_quark
            .get_or_init(InstanceReturn::next_quark)
            .into_glib();
        // SAFETY: `instance` is a live object for the length of the call, and the data under this
        // closure's quark is only ever an `InstanceReturn` this function stored.
        unsafe {
            let mut kept =
                gobject_ffi::g_object_get_qdata(instance, quark).cast::<InstanceReturn>();
            if kept.is_null() {
                kept = Box::into_raw(Box::new(InstanceReturn {
                    outputs: KeptOutputs::default(),
                    object: glib::WeakRef::new(),
                    owner: Arc::clone(&self.owner),
                }));
                gobject_ffi::g_object_set_qdata_full(
                    instance,
                    quark,
                    kept.cast(),
                    Some(InstanceReturn::release),
                );
            }
            &*kept
        }
    }

    /// The copy of a string that this callback gives its C callers without transferring it, which
    /// stays for as long as the callback, or null for `null`.
    fn intern_bytes(&self, value: Unknown<'_>) -> anyhow::Result<*mut c_char> {
        let Some(bytes) = read_bytes(value)? else {
            return Ok(std::ptr::null_mut());
        };
        let key = CString::new(bytes)?;
        let mut retained = self.retained_bytes.borrow_mut();
        if let Some(&existing) = retained.get(&key) {
            return Ok(existing);
        }
        let ptr = bytes_to_glib_full(key.as_bytes())?;
        retained.insert(key, ptr);

        Ok(ptr)
    }

    fn write_retained_bytes_return(&self, result: *mut c_void, value: &Result<Unknown<'_>, ()>) {
        let ptr = value
            .ok()
            .and_then(|value| self.intern_bytes(value).ok())
            .unwrap_or(std::ptr::null_mut());
        unsafe { crate::ffi::Slot::new(result).store(ptr.cast()) };
    }
}

/// Whether a callback gives its C caller a container of this codec without transferring it.
fn is_borrowed_container(codec: &Codec) -> bool {
    matches!(codec, Codec::Array(_) | Codec::HashTable(_)) && codec.transfer().is_borrowed()
}

/// Keeps `stash` in `kept` in place of what `kept` held for the same output, unless that reads the
/// same values, and returns the pointer of the storage `kept` holds then.
fn keep_changed_output(
    kept: &KeptOutputs,
    output: Option<usize>,
    stash: Stash,
) -> anyhow::Result<*mut c_void> {
    if let Some(Stash::Storage(previous)) = kept.borrow().get(&output)
        && matches!(&stash, Stash::Storage(built) if previous.reads_same_as(built))
    {
        return Ok(previous.ptr());
    }
    let ptr = stash.as_ptr("kept output")?;
    let replaced = kept.borrow_mut().insert(output, stash);
    drop(replaced);
    Ok(ptr)
}

/// What a vfunc last gave its C callers on one instance, which the instance holds in its qdata: the
/// outputs it keeps for them, and an object to return again from a skipped call.
struct InstanceReturn {
    outputs: KeptOutputs,
    object: glib::WeakRef<glib::Object>,
    owner: Arc<Owner>,
}

impl InstanceReturn {
    fn next_quark() -> glib::Quark {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        glib::Quark::from_str(format!("gtkx-kept-outputs-{id}"))
    }

    /// Frees the outputs once their instance is finalized, on the thread that owns it, since its
    /// storage can hold handles that only that thread may release.
    ///
    /// # Safety
    ///
    /// `data` must be a pointer `instance_return` obtained from `Box::into_raw`, passed once.
    unsafe extern "C" fn release(data: *mut c_void) {
        guard_ffi_boundary("kept output release", || {
            // SAFETY: the caller passes the box `instance_return` stored, once.
            let kept = unsafe { Box::from_raw(data.cast::<Self>()) };
            if kept.owner.is_current_thread() {
                return;
            }
            let owner = Arc::clone(&kept.owner);
            let address = Box::into_raw(kept) as usize;
            owner.invoke("kept output release", move || {
                // SAFETY: `address` came from `Box::into_raw` above, and only this work frees it.
                drop(unsafe { Box::from_raw(address as *mut Self) });
            });
        });
    }
}

fn callback_failure<'e>(
    env: &'e Env,
    thrown: Unknown<'e>,
) -> anyhow::Result<Option<CallbackFailure<'e>>> {
    if thrown.get_type()? != ValueType::Object {
        return Ok(None);
    }
    let object = Object::from_raw(env.raw(), thrown.raw());
    let handle: Unknown<'e> = object.get_named_property("nativeError")?;
    if handle.get_type()? != ValueType::External {
        return Ok(None);
    }
    let pointer = value::handle_ptr_checked(handle, "GError", |handle| {
        anyhow::ensure!(
            handle.boxed_type() == Some(glib::Error::static_type()),
            "Expected a boxed GError handle"
        );
        Ok(())
    })?;
    anyhow::ensure!(!pointer.is_null(), "Expected a non-null GError handle");

    Ok(Some(CallbackFailure {
        native_error: pointer.cast(),
        thrown: object.get_named_property("thrown")?,
        on_stored: object.get_named_property("onStored")?,
    }))
}

fn ffi_slot_count(codec: &Codec) -> usize {
    let mut types: Vec<libffi::Type> = Vec::with_capacity(3);
    codec.append_ffi_arg_types(&mut types);

    types.len()
}

unsafe fn read_callback_arg<'e>(
    env: &'e Env,
    codec: &CallbackCodec,
    args: *const *const c_void,
    slot: usize,
) -> anyhow::Result<Unknown<'e>> {
    let fn_ptr = unsafe { (*args.add(slot)).cast::<*mut c_void>().read_unaligned() };

    if fn_ptr.is_null() {
        return Ok(value::js_null(env)?);
    }

    let user_data = if codec.has_user_data {
        unsafe { (*args.add(slot + 1)).cast::<*mut c_void>().read_unaligned() }
    } else {
        std::ptr::null_mut()
    };
    let owner = if codec.scope == CallbackScope::Notified && codec.has_destroy {
        anyhow::ensure!(
            codec.destroy_kind == DestroyNotifyKind::DestroyNotify,
            "A decoded callback requires a data-only destroy notify"
        );
        let destroy_slot = slot + 1 + usize::from(codec.has_user_data);
        let destroy = unsafe {
            (*args.add(destroy_slot))
                .cast::<*mut c_void>()
                .read_unaligned()
        };
        if destroy.is_null() {
            None
        } else {
            Some(Handle::callback_data(user_data, unsafe {
                std::mem::transmute::<*mut c_void, crate::handle::BoxedFreeFn>(destroy)
            }))
        }
    } else {
        None
    };
    let lent = codec.scope == CallbackScope::Call
        || (codec.scope == CallbackScope::Notified && owner.is_none());
    let function = Handle::function(fn_ptr, owner, codec.scope == CallbackScope::Async, lent);
    let user_data = if user_data.is_null() {
        Either::B(Null)
    } else {
        Either::A(External::new(Handle::pointer(user_data, &function)))
    };
    Ok(DecodedCallback {
        function: External::new(function),
        user_data,
    }
    .into_unknown(env)?)
}

/// Reads the value an inout slot holds when the callback starts. An object, boxed or fundamental
/// instance arrives as a reference of its own, so the slot keeps the one its caller transferred
/// until the write-back replaces it, and a callback that throws leaves the slot as it was. A plain
/// struct arrives as its caller's own, lent until the callback returns.
fn seed_ref<'e>(
    env: &'e Env,
    inner_ptr: *mut c_void,
    inner_codec: &Codec,
    siblings: &SiblingArgs<'_>,
) -> anyhow::Result<Unknown<'e>> {
    if inner_ptr.is_null() {
        return Ok(value::js_null(env)?);
    }
    let seeded = match inner_codec {
        Codec::Object(_) | Codec::Boxed(_) | Codec::Fundamental(_) => {
            // SAFETY: the C caller lends `inner_ptr` for the length of the call, and the slot
            // holds null or an instance of the type the inner codec describes.
            return unsafe { inner_codec.read(env, ReadCtx::slot(inner_ptr, "ref seed")) };
        }
        Codec::Struct(_) => {
            // SAFETY: the C caller lends `inner_ptr` and the struct it points to for the length of
            // the call, and the slot holds null or a struct of the layout the inner codec describes.
            return unsafe {
                inner_codec.read(
                    env,
                    ReadCtx::slot(inner_ptr, "ref seed")
                        .with_transfer(inner_codec.transfer())
                        .lent(),
                )
            };
        }
        Codec::Bytes(bytes_codec) if bytes_codec.length.is_none() => {
            unsafe { bytes_codec.read(env, ReadCtx::slot(inner_ptr, "ref seed")) }
                .report_err("callback: failed to seed ref")
        }
        Codec::Array(array_codec) => {
            let value_ptr = unsafe { inner_ptr.cast::<*mut c_void>().read_unaligned() };
            return array_codec.decode_borrowed_with_context(
                env,
                &Stash::Ptr(value_ptr),
                siblings.stashes,
                siblings.codecs,
            );
        }
        _ => None,
    };

    match seeded {
        Some(unknown) => Ok(unknown),
        None => Ok(value::js_null(env)?),
    }
}

unsafe fn read_pointer_arg(args: &[*const c_void], index: usize) -> *mut c_void {
    args.get(index)
        .filter(|slot| !slot.is_null())
        .map_or(std::ptr::null_mut(), |slot| unsafe {
            *slot.cast::<*mut c_void>()
        })
}

unsafe fn c_str_lossy(value: *const c_char) -> Option<String> {
    (!value.is_null()).then(|| {
        unsafe { std::ffi::CStr::from_ptr(value) }
            .to_string_lossy()
            .into_owned()
    })
}

/// Names the signal emission `hint` describes on `instance`, through type and signal queries that
/// are safe on any thread.
unsafe fn describe_emission(
    hint: *const gobject_ffi::GSignalInvocationHint,
    instance: *mut c_void,
) -> Option<String> {
    if hint.is_null() || instance.is_null() {
        return None;
    }
    let (signal_id, detail) = unsafe { ((*hint).signal_id, (*hint).detail) };
    let mut query = std::mem::MaybeUninit::<gobject_ffi::GSignalQuery>::zeroed();
    unsafe { gobject_ffi::g_signal_query(signal_id, query.as_mut_ptr()) };
    let query = unsafe { query.assume_init() };
    let name = unsafe { c_str_lossy(query.signal_name) }?;
    let detail = if detail == 0 {
        String::new()
    } else {
        unsafe { c_str_lossy(glib::ffi::g_quark_to_string(detail)) }
            .map_or_else(String::new, |detail| format!("::{detail}"))
    };
    let instance_type =
        unsafe { (*(*instance.cast::<gobject_ffi::GTypeInstance>()).g_class).g_type };
    let type_name = unsafe { c_str_lossy(gobject_ffi::g_type_name(instance_type)) }?;
    Some(format!(
        "The JavaScript handler for signal '{name}{detail}' on {type_name}"
    ))
}

impl ClosureData {
    /// Names this callback for a message about a call, which may have arrived on a thread other than
    /// its owner's. It reads only what the owning thread fixed before passing the callback to C, and queries the emission
    /// through the thread-safe signal API.
    unsafe fn describe_call(&self, args: &[*const c_void]) -> String {
        match self.role.get() {
            CallbackRole::ClosureMarshal => {
                let hint = unsafe { read_pointer_arg(args, MARSHAL_INVOCATION_HINT) };
                let params = unsafe { read_pointer_arg(args, MARSHAL_PARAM_VALUES) };
                let has_params = args
                    .get(MARSHAL_N_PARAM_VALUES)
                    .filter(|slot| !slot.is_null())
                    .is_some_and(|slot| unsafe { *slot.cast::<u32>() } > 0);
                let instance = if !hint.is_null() && has_params && !params.is_null() {
                    unsafe { gobject_ffi::g_value_peek_pointer(params.cast()) }
                } else {
                    std::ptr::null_mut()
                };
                unsafe { describe_emission(hint.cast(), instance) }
                    .unwrap_or_else(|| "A JavaScript closure".to_owned())
            }
            CallbackRole::ClosureCallback => {
                let instance = unsafe { read_pointer_arg(args, 0) };
                let hint = if instance.is_null() {
                    std::ptr::null_mut()
                } else {
                    unsafe { gobject_ffi::g_signal_get_invocation_hint(instance.cast()) }
                };
                unsafe { describe_emission(hint, instance) }
                    .unwrap_or_else(|| "A JavaScript signal handler".to_owned())
            }
            CallbackRole::Vfunc => format!("The JavaScript implementation of {}", self.label),
            CallbackRole::Callback => "A JavaScript callback".to_owned(),
        }
    }

    /// Whether this is a virtual function implementation called on an instance whose JavaScript
    /// wrapper was collected, or an emission hook called for one. It could no longer reach the
    /// instance's JavaScript state, so the call is skipped.
    unsafe fn is_called_for_collected(&self, args: &[*const c_void]) -> bool {
        let instance = if let Some(index) = self.emission_values_index {
            unsafe { emitter_of(read_pointer_arg(args, self.arg_slot(index)).cast()) }
        } else if matches!(self.role.get(), CallbackRole::Vfunc)
            && matches!(self.arg_codecs.first(), Some(Codec::Object(_)))
        {
            unsafe { *args[0].cast::<*mut gobject_ffi::GObject>() }
        } else {
            return false;
        };

        !instance.is_null() && unsafe { value::wrapper::is_collected(instance) }
    }

    /// The position in a call's logical arguments of the first word of the argument at `index`.
    fn arg_slot(&self, index: usize) -> usize {
        self.arg_codecs[..index].iter().map(ffi_slot_count).sum()
    }

    /// Reports, once per callback, a call that was skipped because JavaScript could not run it
    /// where `place` says it was called, for the reason `cause` gives. A log handler, which
    /// `GLib`'s default handler stands in for, reports nothing: `GLib` calls it from inside its
    /// logging, where a message logged on the same thread aborts the process, and the default
    /// handler prints the message the handler would have received.
    unsafe fn warn_skipped(
        &self,
        args: &[*const c_void],
        place: &str,
        cause: std::fmt::Arguments<'_>,
    ) {
        if self.stand_in.get() == glib::ffi::g_log_default_handler as *mut c_void
            || self.warned_skip.swap(true, Ordering::Relaxed)
        {
            return;
        }
        let subject = unsafe { self.describe_call(args) };
        let fallback = match (self.stand_in.get().is_null(), self.role.get()) {
            (true, _) => "",
            (false, CallbackRole::Vfunc) => "; the implementation it overrides ran instead",
            (false, _) => "; the C function that stands in for it ran instead",
        };
        glib::g_warning!(
            "Gtkx",
            "{subject} was called on {place} and was skipped{fallback}. {cause}"
        );
    }

    /// Releases what the C caller transferred with the arguments of a call that never reads them,
    /// on the thread the call came from, as a C callback would; what the caller lends stays its
    /// own.
    ///
    /// # Safety
    ///
    /// `args` must be the libffi argument array, in logical order, of the invocation being skipped.
    unsafe fn release_handed_args(&self, args: &[*const c_void]) {
        let handed = self
            .handed_args
            .get()
            .expect("ensure_callback resolves what a callback is passed before C can call it");
        if handed.is_empty() {
            return;
        }
        // SAFETY: the caller passes the argument array of the invocation being skipped.
        let stashes = unsafe { self.sibling_stashes(args.as_ptr()) };
        let siblings = SiblingArgs {
            stashes: &stashes,
            codecs: &self.arg_codecs,
        };
        for arg in handed {
            // SAFETY: as for this function.
            unsafe { arg.release(args, &siblings) }
                .report_err("callback: releasing an argument of a skipped call");
        }
    }

    /// Releases a one-shot callback that was skipped on another thread, on the thread that owns it.
    /// The owner may free this data as soon as the release is posted, so the caller must not touch
    /// it afterwards.
    fn release_skipped_oneshot(&self) {
        if !self.is_oneshot {
            return;
        }
        let data_address = std::ptr::from_ref(self) as usize;
        self.owner
            .invoke("skipped one-shot callback cleanup", move || {
                let data = unsafe { &*(data_address as *const Self) };
                if let Some(state_ptr) = data.take_oneshot_state() {
                    unsafe { ClosureState::release(state_ptr) };
                }
            });
    }
}

/// Stands in for a call that does not reach JavaScript. A virtual function implementation runs
/// the one it overrides, and a callback with a fallback function runs that function; either takes
/// over the arguments and returns the result. Any other callback returns its fallback, a constant
/// or one of the arguments, and releases what the C caller transferred with the other arguments, as
/// reading them would have. A null result that the C caller would read is replaced as
/// [`ClosureData::required_return`] describes.
unsafe fn skip_call(
    cif: &libffi_low::ffi_cif,
    result: &mut u64,
    args: *const *const c_void,
    logical_args: &[*const c_void],
    data: &ClosureData,
) {
    let stand_in = data.stand_in.get();
    if stand_in.is_null() {
        // SAFETY: `logical_args` are the arguments of the call being skipped, in logical order.
        unsafe {
            data.release_handed_args(logical_args);
            data.clear_references(logical_args.as_ptr());
            data.report_failure(logical_args.as_ptr(), result);
        }
        if let Some(index) = data.fallback_arg_index {
            let slot = data.arg_slot(index);
            // SAFETY: `prepare` accepts only an argument that holds an instance, whose slot holds
            // one pointer word.
            let value = unsafe { logical_args[slot].cast::<*mut c_void>().read_unaligned() };
            *result = value as u64;
        }
    } else {
        // SAFETY: the C function that stands in for the call has its signature.
        unsafe {
            libffi_low::call_return_into(
                std::ptr::from_ref(cif).cast_mut(),
                libffi_low::CodePtr(stand_in),
                args.cast_mut().cast(),
                std::ptr::from_mut(result).cast(),
            );
        }
    }
    if *result == 0
        // SAFETY: `logical_args` are the arguments of the call being skipped, in logical order.
        && let Some(word) = unsafe { data.required_return(logical_args.as_ptr()) }
    {
        *result = word;
    }
}

/// How long the owning thread may stay inside one native call before a call waiting for it on
/// another thread is skipped. That native call may itself wait for the calling thread, as a
/// pipeline's state change waits for the streaming thread whose callback is waiting here.
const OWNER_STALL_LIMIT: Duration = Duration::from_millis(100);

/// How often a waiting thread checks whether the owning thread has stalled.
const OWNER_STALL_POLL: Duration = Duration::from_millis(10);

#[derive(Clone, Copy, PartialEq, Eq)]
enum HandoffStage {
    Waiting,
    Running,
    Finished,
    Skipped,
}

/// A callback invocation from another thread, passed to the owning thread. The pointers belong to
/// the calling thread's frame, which stays alive while the stage is `Waiting` or `Running`.
#[derive(Clone, Copy)]
struct ForeignCall {
    cif: *const libffi_low::ffi_cif,
    result: *mut u64,
    args: *const *const c_void,
    logical_args: *const *const c_void,
    data: *const ClosureData,
    emission: *const Emission,
}

// SAFETY: only the owning thread dereferences the pointers, and only while the calling thread waits
// for it with the stage `Running`, so the frame they point into is alive and not used concurrently.
unsafe impl Send for ForeignCall {}
// SAFETY: as for `Send`; the calling thread never reads the pointers after transferring them.
unsafe impl Sync for ForeignCall {}

struct Handoff {
    call: ForeignCall,
    stage: Mutex<HandoffStage>,
    changed: Condvar,
}

impl Handoff {
    fn lock(&self) -> MutexGuard<'_, HandoffStage> {
        self.stage.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Runs the call on the owning thread unless the calling thread already gave up on it.
    fn run(&self) {
        {
            let mut stage = self.lock();
            if *stage != HandoffStage::Waiting {
                return;
            }
            *stage = HandoffStage::Running;
        }
        let _finished = HandoffFinish(self);
        let ForeignCall {
            cif,
            result,
            args,
            logical_args,
            data,
            emission,
        } = self.call;
        // SAFETY: the stage is `Running`, so the calling thread is waiting with its frame, and the
        // callback data it was invoked with, alive until `_finished` moves the stage on.
        unsafe {
            let data = &*data;
            let logical_args = std::slice::from_raw_parts(logical_args, data.native_arg_count);
            let emission = emission.as_ref();
            call_on_owner(&*cif, &mut *result, args, logical_args, data, emission);
        }
    }

    /// Waits until the owning thread has run the call, or gives up on it while the owner has not
    /// started it and has stayed inside one native call for [`OWNER_STALL_LIMIT`]. Returns whether
    /// the call ran.
    fn wait(&self, owner: &Owner) -> bool {
        let mut stage = self.lock();
        loop {
            stage = match *stage {
                HandoffStage::Finished => return true,
                HandoffStage::Skipped => return false,
                HandoffStage::Running => self
                    .changed
                    .wait(stage)
                    .unwrap_or_else(PoisonError::into_inner),
                HandoffStage::Waiting if owner.has_stalled(OWNER_STALL_LIMIT) => {
                    *stage = HandoffStage::Skipped;
                    return false;
                }
                HandoffStage::Waiting => {
                    self.changed
                        .wait_timeout(stage, OWNER_STALL_POLL)
                        .unwrap_or_else(PoisonError::into_inner)
                        .0
                }
            };
        }
    }
}

/// Releases the calling thread once the owning thread is done with its call, on unwinding too.
struct HandoffFinish<'a>(&'a Handoff);

impl Drop for HandoffFinish<'_> {
    fn drop(&mut self) {
        *self.0.lock() = HandoffStage::Finished;
        self.0.changed.notify_all();
    }
}

/// Runs a callback that was called on the thread that owns the JavaScript environment.
unsafe fn call_on_owner(
    cif: &libffi_low::ffi_cif,
    result: &mut u64,
    args: *const *const c_void,
    logical_args: &[*const c_void],
    data: &ClosureData,
    emission: Option<&Emission>,
) {
    if release_queue::is_retiring()
        || data.js_fn.borrow().is_none()
        || unsafe { data.is_called_for_collected(logical_args) }
    {
        unsafe { skip_call(cif, result, args, logical_args, data) };
        return;
    }
    if let Some(emission) = emission
        && unsafe { value::wrapper::is_collected(emission.emitter) }
    {
        unsafe { emission.refuse() };
        return;
    }
    if !data.owner.is_on_own_stack() {
        // SAFETY: `cif`, `result`, `args` and `logical_args` are the trampoline's own, as for any
        // skipped call.
        unsafe {
            data.warn_skipped(
                logical_args,
                "a fiber",
                format_args!(
                    "JavaScript cannot run on the stack of a fiber. See \
                     https://gtkx.dev/v2/guide/troubleshooting#a-callback-is-skipped-on-a-fiber"
                ),
            );
            skip_call(cif, result, args, logical_args, data);
        }
        data.release_skipped_oneshot();
        return;
    }
    if lends_javascript_memory() {
        // SAFETY: `logical_args` are the arguments this callback was invoked with, in order.
        let subject = unsafe { data.describe_call(logical_args) };
        CallbackErrorScope::deliver(
            node_env::env(),
            napi::Error::new(
                Status::GenericFailure,
                format!(
                    "{subject} was skipped: native code called it while a call read or wrote the \
                     memory of a typed array directly"
                ),
            ),
        );
        // SAFETY: `cif`, `result`, `args` and `logical_args` are the trampoline's own, as for any
        // skipped call.
        unsafe { skip_call(cif, result, args, logical_args, data) };
        data.release_skipped_oneshot();
        return;
    }
    keep_lent_originals();
    let state_ptr = {
        let _javascript = release_queue::mark_activity(false);
        unsafe { data.handle_call(logical_args.as_ptr(), (&raw mut *result).cast::<c_void>()) }
    };
    if let Some(ptr) = state_ptr {
        release_queue::defer(move || {
            guard_ffi_boundary("callback one-shot cleanup", || {
                unsafe { ClosureState::release(ptr) };
            });
        });
    }
}

/// Passes a callback called on another thread to the owning thread and waits for it there, as
/// [`Handoff::wait`] describes. Returns whether it ran.
unsafe fn call_from_other_thread(
    cif: &libffi_low::ffi_cif,
    result: &mut u64,
    args: *const *const c_void,
    logical_args: &[*const c_void],
    data: &ClosureData,
    emission: *const Emission,
) -> bool {
    let handoff = Arc::new(Handoff {
        call: ForeignCall {
            cif,
            result,
            args,
            logical_args: logical_args.as_ptr(),
            data,
            emission,
        },
        stage: Mutex::new(HandoffStage::Waiting),
        changed: Condvar::new(),
    });
    let owner = Arc::clone(&data.owner);
    let queued = Arc::clone(&handoff);
    owner.invoke("callback from another thread", move || queued.run()) && handoff.wait(&owner)
}

unsafe extern "C" fn closure_entry(
    cif: &libffi_low::ffi_cif,
    result: &mut u64,
    args: *const *const c_void,
    data: &ClosureData,
) {
    *result = data.fallback_return;
    let emission = EMISSION.replace(std::ptr::null());
    guard_ffi_boundary("callback entry", || {
        let mut logical_args: SmallVec<[*const c_void; 8]> =
            SmallVec::from_elem(std::ptr::null(), data.native_arg_count);
        for (native_index, &logical_index) in data.arg_order.iter().enumerate() {
            logical_args[logical_index] = unsafe { *args.add(native_index) };
        }
        if data.owner.is_current_thread() {
            // SAFETY: `call_for_emission` keeps the emission in its frame until this call returns.
            let emission = unsafe { emission.as_ref() };
            unsafe { call_on_owner(cif, result, args, &logical_args, data, emission) };
        } else if !unsafe {
            call_from_other_thread(cif, result, args, &logical_args, data, emission)
        } {
            unsafe {
                data.warn_skipped(
                    &logical_args,
                    "another thread",
                    format_args!(
                        "GTKX runs such a call on the main thread while the calling thread waits, \
                         but the main thread had shut down or stayed inside one native call for \
                         {} ms, which may be waiting for the calling thread. See \
                         https://gtkx.dev/v2/guide/workers#callbacks-from-other-threads",
                        OWNER_STALL_LIMIT.as_millis()
                    ),
                );
            }
            unsafe { skip_call(cif, result, args, &logical_args, data) };
            data.release_skipped_oneshot();
        }
    });
}

pub(crate) fn retire_callbacks() {
    let callbacks: Vec<_> = LIVE_CALLBACKS
        .with_borrow_mut(std::mem::take)
        .into_values()
        .filter_map(|callback| callback.upgrade())
        .collect();
    for callback in &callbacks {
        callback.js_fn.borrow_mut().take();
    }
    for callback in callbacks {
        callback.release_retained();
    }
}
