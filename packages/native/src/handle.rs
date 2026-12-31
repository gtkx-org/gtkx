mod boxed;
mod external_memory;
mod fundamental;
mod lease;
pub(crate) mod surface;

use std::cell::{Cell, OnceCell, RefCell};
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

pub use boxed::{Boxed, BoxedFreeFn};
use external_memory::ExternalMemory;
pub use fundamental::{Fundamental, RefFn, UnrefFn};
use glib::prelude::{ObjectExt as _, ObjectType as _};
pub(crate) use lease::{LeaseScope, RecordLease};
use libloading::os::unix::Library;

use crate::ffi::PendingTransfer;
use crate::value::wrapper::WrapperLease;

const GOBJECT_SIZE_HINT: i64 = 512;
const STRUCT_SIZE_HINT: i64 = 256;

pub const LENT_INSTANCE: &str =
    "the instance a dispose or finalize override receives is valid only until the override returns";

pub const LENT_MEMORY: &str =
    "memory a C caller lends to a callback is valid only until that callback returns";

pub const RELEASED_HANDLE: &str = "the value was released early, such as by `[Symbol.dispose]()`, a `using` declaration or a call that took it over, so nothing remains to reach through it";

pub const CALLED_ONCE: &str =
    "an asynchronous callback a C caller transfers can be called only once";

pub const OBJECT_RELEASED_AT_EXIT: &str = "the object was released because the application is quitting, so nothing remains to reach through it";

pub const VALUE_RELEASED_AT_EXIT: &str = "the value was released because the application is quitting, so nothing remains to reach through it";

pub const COLLECTED_OBJECT: &str = "the object was finalized after its wrapper was collected, since a handle keeps its object alive only through the wrapper";

pub const NULL_HANDLE: &str =
    "the handle points at nothing, so there is no memory to reach through it";

thread_local! {
    static OPEN_BORROW_SCOPES: RefCell<Vec<Rc<RefCell<Vec<Handle>>>>> =
        const { RefCell::new(Vec::new()) };
    static REFERENCE_HOLDERS: RefCell<HashMap<usize, std::rc::Weak<HandleInner>>> =
        RefCell::new(HashMap::new());
    static TYPE_NAMES: RefCell<HashSet<Rc<str>>> = RefCell::new(HashSet::new());
    static QUITTING: Cell<bool> = const { Cell::new(false) };
}

/// Records that the application has begun quitting, so an object that ends from now on ended
/// because `quit` released it.
pub(crate) fn begin_quit() {
    QUITTING.set(true);
}

/// The name a library gives a type that has no `GType`: an opaque pointer type, such as
/// `Gst.ClockID`, or a plain record, such as `PangoRectangle`. Names are interned, so comparing two
/// compares one address.
#[derive(Debug, Clone)]
pub struct TypeName(Rc<str>);

impl TypeName {
    #[must_use]
    pub fn intern(name: &str) -> Self {
        TYPE_NAMES.with_borrow_mut(|names| {
            if let Some(interned) = names.get(name) {
                return Self(Rc::clone(interned));
            }

            let interned: Rc<str> = Rc::from(name);
            names.insert(Rc::clone(&interned));

            Self(interned)
        })
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl PartialEq for TypeName {
    fn eq(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.0, &other.0)
    }
}

impl Eq for TypeName {}

impl std::fmt::Display for TypeName {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// The type a handle's memory was allocated for or decoded as, which a codec expecting another type
/// refuses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeclaredType {
    /// A pointer type a library names, such as `Gst.ClockID`, by that name.
    Pointer(TypeName),
    /// A record without a `GType`, by the name its library gives it.
    Record(TypeName),
    /// A boxed record, by its `GType`.
    Boxed(glib::Type),
}

impl std::fmt::Display for DeclaredType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Pointer(name) | Self::Record(name) => name.fmt(f),
            Self::Boxed(type_) => type_.fmt(f),
        }
    }
}

/// Collects every handle built over memory somebody else owns while the scope is open, so a caller
/// that lends memory for the length of a single call can end all of those borrows at once when the
/// call returns. Scopes nest, and a handle joins the innermost one.
pub struct BorrowScope {
    borrows: Rc<RefCell<Vec<Handle>>>,
}

impl BorrowScope {
    #[must_use]
    pub fn open() -> Self {
        let scope = Self {
            borrows: Rc::new(RefCell::new(Vec::new())),
        };

        OPEN_BORROW_SCOPES.with_borrow_mut(|scopes| scopes.push(Rc::clone(&scope.borrows)));

        scope
    }

    /// Stops collecting and returns the borrows taken while the scope was open, for the caller
    /// to invalidate once the memory behind them is gone.
    #[must_use]
    pub fn close(self) -> Vec<Handle> {
        self.borrows.take()
    }
}

impl Drop for BorrowScope {
    fn drop(&mut self) {
        OPEN_BORROW_SCOPES
            .with_borrow_mut(|scopes| scopes.retain(|open| !Rc::ptr_eq(open, &self.borrows)));
    }
}

fn record_borrow(handle: &Handle) {
    OPEN_BORROW_SCOPES.with_borrow(|scopes| {
        if let Some(scope) = scopes.last() {
            scope.borrow_mut().push(handle.clone());
        }
    });
}

#[derive(Default)]
pub struct FieldStore {
    allocations: RefCell<Vec<(usize, PendingTransfer)>>,
}

impl std::fmt::Debug for FieldStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FieldStore")
            .field("len", &self.allocations.borrow().len())
            .finish()
    }
}

impl FieldStore {
    #[must_use]
    pub(crate) fn take(&self, offset: usize) -> Option<PendingTransfer> {
        let mut allocations = self.allocations.borrow_mut();
        let index = allocations.iter().position(|(at, _)| *at == offset)?;

        Some(allocations.swap_remove(index).1)
    }

    pub fn adopt(&self, offset: usize, transfer: PendingTransfer) {
        let mut allocations = self.allocations.borrow_mut();
        let Some(entry) = allocations.iter_mut().find(|(at, _)| *at == offset) else {
            allocations.push((offset, transfer));
            return;
        };
        let previous = std::mem::replace(&mut entry.1, transfer);
        drop(allocations);
        drop(previous);
    }
}

/// What a handle references, so a codec can reject a value of the wrong kind before its pointer
/// reaches C. `Opaque` is a handle over memory whose layout the handle does not record, such as a borrowed
/// pointer or a field aliasing its owner, and matches anything.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HandleClass {
    Object,
    Boxed,
    Fundamental,
    Struct,
    Opaque,
    Function,
}

/// What JavaScript may do with the memory behind a handle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    /// Memory GTKX owns, such as a block `alloc` made or a copy a codec took, or storage a caller
    /// lends a callback to fill: its fields can be written.
    Writable,
    /// A view of memory a library keeps, returned or lent without a copy: its fields are
    /// read-only, while a call that takes the record without `const` may still change it, as the
    /// library allows a C caller to.
    Readonly,
    /// A view of memory the library declares `const`: its fields are read-only, and a call that
    /// takes the record without `const` refuses it, as a C compiler would.
    Const,
}

/// Why a handle was released before JavaScript collected it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Release {
    /// On request, such as by `[Symbol.dispose]()`, or as a call took the instance over.
    Early,
    /// As the application quit, while only JavaScript still held the handle.
    AtExit,
}

struct ObjectLifetime {
    ended: Arc<AtomicBool>,
    weak: Arc<glib::SendWeakRef<glib::Object>>,
}

impl ObjectLifetime {
    fn track(object: &glib::Object) -> (Arc<AtomicBool>, Arc<glib::SendWeakRef<glib::Object>>) {
        let key = glib::Quark::from_static_str(glib::gstr!("gtkx-object-lifetime"));
        if let Some(lifetime) = unsafe { object.qdata::<Self>(key) } {
            let lifetime = unsafe { lifetime.as_ref() };
            return (Arc::clone(&lifetime.ended), Arc::clone(&lifetime.weak));
        }

        let ended = Arc::new(AtomicBool::new(false));
        let weak = Arc::new(object.downgrade().into());
        unsafe {
            object.set_qdata(
                key,
                Self {
                    ended: Arc::clone(&ended),
                    weak: Arc::clone(&weak),
                },
            );
        }

        (ended, weak)
    }
}

/// Whether `gobject` has no reference left, as while its finalize override runs. glib-rs asserts in a
/// debug build that an object it borrows has one.
///
/// # Safety
///
/// `gobject` must point to an object whose memory is not freed yet.
pub(crate) unsafe fn is_finalizing(gobject: *mut glib::gobject_ffi::GObject) -> bool {
    // SAFETY: the caller passes an object that is still allocated.
    unsafe { glib::ffi::g_atomic_int_get((&raw const (*gobject).ref_count).cast()) == 0 }
}

/// A flag that turns true once `object` is finalized, which stays readable after its memory is gone.
pub(crate) fn finalization_flag(object: &glib::Object) -> Arc<AtomicBool> {
    ObjectLifetime::track(object).0
}

impl Drop for ObjectLifetime {
    fn drop(&mut self) {
        self.ended.store(true, Ordering::Release);
    }
}

enum HandleKind {
    Object {
        ptr: Cell<*mut c_void>,
        owned: Cell<Option<glib::Object>>,
        lent: bool,
        lifetime: Option<Arc<AtomicBool>>,
        weak: Arc<glib::SendWeakRef<glib::Object>>,
        wrapper: RefCell<std::rc::Weak<crate::value::wrapper::WrapperHandle>>,
    },
    Boxed(Boxed),
    Fundamental(Fundamental),
    Struct {
        ptr: Cell<*mut c_void>,
        free_fn: Cell<Option<BoxedFreeFn>>,
    },
    Borrowed {
        ptr: *mut c_void,
        /// The handle was built inside a [`BorrowScope`], so its borrow ends with the callback
        /// the memory was lent to.
        lent: bool,
    },
    OwnedOpaque(*mut c_void),
    Static(*mut c_void),
    CallbackData {
        ptr: *mut c_void,
        destroy: BoxedFreeFn,
    },
    Pointer {
        ptr: *mut c_void,
        owner: Handle,
    },
    Function {
        ptr: *mut c_void,
        owner: Option<Handle>,
        library: Option<Arc<Library>>,
        once: bool,
        lent: bool,
    },
    Field {
        owner: Handle,
        offset: usize,
    },
}

struct HandleInner {
    kind: HandleKind,
    kept_alive: RefCell<Vec<Handle>>,
    dependents: RefCell<Vec<std::rc::Weak<HandleInner>>>,
    fields: FieldStore,
    pointer_storage: RefCell<Option<(Handle, bool)>>,
    invalidated: Cell<bool>,
    released: Cell<Option<Release>>,
    record_leases: Cell<usize>,
    allocated_bytes: Cell<Option<usize>>,
    value_safe: Cell<bool>,
    access: Cell<Access>,
    declared_type: OnceCell<DeclaredType>,
    external_memory: ExternalMemory,
}

/// A shared reference to one native instance. Cloning shares the same instance, so a value that
/// is inside another one, such as a struct field read in place, can hold its owner alive for as
/// long as JavaScript can still reach the field.
#[derive(Clone)]
pub struct Handle {
    inner: Rc<HandleInner>,
}

impl std::fmt::Debug for Handle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let name = match self.inner.kind {
            HandleKind::Object { .. } => "Object",
            HandleKind::Boxed(_) => "Boxed",
            HandleKind::Fundamental(_) => "Fundamental",
            HandleKind::Struct { .. } => "Struct",
            HandleKind::Borrowed { .. } => "Borrowed",
            HandleKind::OwnedOpaque(_) => "OwnedOpaque",
            HandleKind::Static(_) => "Static",
            HandleKind::CallbackData { .. } => "CallbackData",
            HandleKind::Pointer { .. } => "Pointer",
            HandleKind::Function { .. } => "Function",
            HandleKind::Field { .. } => "Field",
        };
        f.debug_struct("Handle")
            .field("kind", &name)
            .field("ptr", &self.as_ptr())
            .field("fields", &self.inner.fields)
            .finish_non_exhaustive()
    }
}

impl From<HandleKind> for Handle {
    fn from(kind: HandleKind) -> Self {
        Self {
            inner: Rc::new(HandleInner {
                kind,
                kept_alive: RefCell::new(Vec::new()),
                dependents: RefCell::new(Vec::new()),
                fields: FieldStore::default(),
                pointer_storage: RefCell::new(None),
                invalidated: Cell::new(false),
                released: Cell::new(None),
                record_leases: Cell::new(0),
                allocated_bytes: Cell::new(None),
                value_safe: Cell::new(false),
                access: Cell::new(Access::Readonly),
                declared_type: OnceCell::new(),
                external_memory: ExternalMemory::default(),
            }),
        }
    }
}

impl From<Boxed> for Handle {
    fn from(boxed: Boxed) -> Self {
        let is_gvalue = boxed.is_gvalue();
        let handle = Self::from(HandleKind::Boxed(boxed)).with_access(Access::Writable);
        if is_gvalue {
            handle.track_reference_holder();
        }
        handle
    }
}

impl From<Fundamental> for Handle {
    fn from(fundamental: Fundamental) -> Self {
        HandleKind::Fundamental(fundamental).into()
    }
}

impl Handle {
    #[must_use]
    pub fn callback_data(ptr: *mut c_void, destroy: BoxedFreeFn) -> Self {
        HandleKind::CallbackData { ptr, destroy }.into()
    }

    #[must_use]
    pub fn function(ptr: *mut c_void, owner: Option<Handle>, once: bool, lent: bool) -> Self {
        let handle: Self = HandleKind::Function {
            ptr,
            owner,
            library: None,
            once,
            lent,
        }
        .into();
        if lent {
            record_borrow(&handle);
        }
        handle
    }

    /// An executable address that retains the library exporting it independently of any
    /// JavaScript library handle or compiled signature.
    #[must_use]
    pub fn library_function(ptr: *mut c_void, library: Arc<Library>) -> Self {
        HandleKind::Function {
            ptr,
            owner: None,
            library: Some(library),
            once: false,
            lent: false,
        }
        .into()
    }

    #[must_use]
    pub fn pointer(ptr: *mut c_void, owner: &Handle) -> Self {
        HandleKind::Pointer {
            ptr,
            owner: owner.clone(),
        }
        .into()
    }

    pub fn function_ptr(&self) -> anyhow::Result<*mut c_void> {
        self.retain_lease()?;
        anyhow::ensure!(!self.is_invalidated(), "{}", self.ended_reason());
        let HandleKind::Function { ptr, .. } = self.inner.kind else {
            anyhow::bail!("The handle does not reference a native function");
        };
        anyhow::ensure!(!ptr.is_null(), "{NULL_HANDLE}");
        Ok(ptr)
    }

    /// Validates a lifecycle operation whose address can be retained and invoked during native
    /// destruction, independently of JavaScript execution or callback borrow scopes.
    pub fn lifecycle_function_ptr(&self) -> anyhow::Result<*mut c_void> {
        anyhow::ensure!(
            matches!(
                self.inner.kind,
                HandleKind::Function {
                    library: Some(_),
                    once: false,
                    lent: false,
                    ..
                }
            ),
            "A lifecycle operation requires a library-backed function handle"
        );
        self.function_ptr()
    }

    #[must_use]
    pub fn is_process_static(&self) -> bool {
        match &self.inner.kind {
            HandleKind::Static(_) => true,
            HandleKind::Function {
                owner,
                once: false,
                lent: false,
                ..
            } => owner.as_ref().is_none_or(Handle::is_process_static),
            HandleKind::Field { owner, .. } | HandleKind::Pointer { owner, .. } => {
                owner.is_process_static()
            }
            _ => false,
        }
    }

    pub fn retain_owned(&self) -> anyhow::Result<Self> {
        anyhow::ensure!(!self.is_invalidated(), "{}", self.ended_reason());
        let retained = match &self.inner.kind {
            HandleKind::Object { lent: false, .. } => Self::decoded_gobject(
                self.acquire_lease()?
                    .ok_or_else(|| anyhow::anyhow!("{}", self.ended_reason()))?,
            ),
            HandleKind::Object { lent: true, .. }
            | HandleKind::Borrowed { .. }
            | HandleKind::Function { lent: true, .. }
            | HandleKind::Function { once: true, .. } => {
                anyhow::bail!("A borrowed native handle cannot acquire an independent lifetime");
            }
            HandleKind::Fundamental(fundamental) if !fundamental.is_owned() => {
                anyhow::bail!(
                    "A borrowed fundamental handle cannot acquire an independent lifetime"
                );
            }
            HandleKind::Field { owner, offset } => {
                let retained: Self = HandleKind::Field {
                    owner: owner.retain_owned()?,
                    offset: *offset,
                }
                .into();
                retained
                    .with_declared_layout(self.allocated_bytes(), self.is_value_safe())
                    .with_declared_type(self.declared_type().cloned())
                    .with_access(self.access())
            }
            HandleKind::Pointer { owner, ptr } => Self::pointer(*ptr, &owner.retain_owned()?)
                .with_declared_layout(self.allocated_bytes(), self.is_value_safe())
                .with_declared_type(self.declared_type().cloned())
                .with_access(self.access()),
            HandleKind::Function {
                owner,
                ptr,
                library,
                ..
            } => HandleKind::Function {
                ptr: *ptr,
                owner: owner.as_ref().map(Handle::retain_owned).transpose()?,
                library: library.clone(),
                once: false,
                lent: false,
            }
            .into(),
            _ => self.clone(),
        };
        Ok(retained)
    }

    pub fn begin_function_call(&self) -> anyhow::Result<*mut c_void> {
        let ptr = self.function_ptr()?;
        if matches!(self.inner.kind, HandleKind::Function { once: true, .. }) {
            self.invalidate();
        }
        Ok(ptr)
    }

    /// A handle over memory that belongs to whoever transferred the pointer. Built inside a
    /// [`BorrowScope`], it joins that scope, so the borrow ends when the scope's owner says so.
    pub fn from_glib_borrow(ptr: *mut c_void) -> Self {
        let lent = OPEN_BORROW_SCOPES.with_borrow(|scopes| !scopes.is_empty());
        let handle: Self = HandleKind::Borrowed { ptr, lent }.into();

        record_borrow(&handle);

        handle
    }

    /// A handle over an opaque instance a call transferred in full, which JavaScript now owns.
    /// Nothing here knows how to free the instance, so dropping the handle leaves it allocated;
    /// only [`Handle::hand_over`] passes it on.
    #[must_use]
    pub fn owned_opaque(ptr: *mut c_void) -> Self {
        HandleKind::OwnedOpaque(ptr).into()
    }

    /// Ends an owned opaque or boxed handle as a call takes its instance over, so every later use
    /// throws instead of giving C an instance it no longer has. The caller holds the only lease
    /// on the handle, so nothing else in progress uses the instance. Any other handle is refused:
    /// an instance C only lent is not JavaScript's to give away.
    pub fn hand_over(&self) -> anyhow::Result<()> {
        match &self.inner.kind {
            HandleKind::OwnedOpaque(_) => {}
            HandleKind::Boxed(boxed) => {
                anyhow::ensure!(
                    self.inner.record_leases.get() == 1,
                    "A value that a native operation still in progress is using cannot be transferred"
                );
                boxed.forget();
            }
            _ => anyhow::bail!(
                "Only a handle that owns its instance can be passed on in full, not one a call lent"
            ),
        }
        self.inner.released.set(Some(Release::Early));
        self.release_dependents(Release::Early);
        self.inner.external_memory.release();
        Ok(())
    }

    #[must_use]
    pub fn owned_struct(ptr: *mut c_void) -> Self {
        Self::owned_struct_with_free_fn(ptr, None)
    }

    /// Owns a plain struct allocation released by `free_fn`, falling back to `g_free` when the
    /// struct declares no free function of its own.
    #[must_use]
    pub fn owned_struct_with_free_fn(ptr: *mut c_void, free_fn: Option<BoxedFreeFn>) -> Self {
        Self::from(HandleKind::Struct {
            ptr: Cell::new(ptr),
            free_fn: Cell::new(free_fn),
        })
        .with_access(Access::Writable)
    }

    /// Releases an owned plain struct through `free_fn` from now on, as storage this side
    /// allocated needs once a call has filled it with memory the struct owns. Any other handle
    /// keeps its release.
    pub(crate) fn release_struct_with(&self, free_fn: BoxedFreeFn) {
        if let HandleKind::Struct { free_fn: slot, .. } = &self.inner.kind {
            slot.set(Some(free_fn));
        }
    }

    /// Releases only the memory of an owned plain struct or boxed value from now on, and nothing it
    /// holds, as storage this side allocated needs once the call that was to fill it has failed.
    /// Any other handle keeps its release.
    pub(crate) fn release_storage_only(&self) {
        match &self.inner.kind {
            HandleKind::Struct { free_fn, .. } => free_fn.set(None),
            HandleKind::Boxed(boxed) => boxed.release_storage_only(),
            _ => {}
        }
    }

    pub(crate) fn is_owned_struct(&self) -> bool {
        matches!(&self.inner.kind, HandleKind::Struct { .. })
    }

    pub(crate) fn is_borrowed(&self) -> bool {
        matches!(&self.inner.kind, HandleKind::Borrowed { .. })
    }

    /// Whether the memory behind the handle is memory a C caller lent a running callback, whose
    /// return ends it: a borrow built inside a [`BorrowScope`], as the callback's arguments are
    /// read, or memory that lies in one.
    pub(crate) fn is_lent(&self) -> bool {
        matches!(
            self.memory_owner().inner.kind,
            HandleKind::Borrowed { lent: true, .. }
        )
    }

    pub(crate) fn set_pointer_storage(&self, storage: Handle, is_callback: bool) {
        self.inner
            .pointer_storage
            .replace(Some((storage, is_callback)));
    }

    pub(crate) fn pointer_storage(&self) -> Option<Handle> {
        self.inner
            .pointer_storage
            .borrow()
            .as_ref()
            .and_then(|(storage, is_callback)| is_callback.then(|| storage.clone()))
    }

    /// Records how many bytes the memory behind the handle holds: the size of an allocation, the
    /// layout size of a decoded record, or a class or instance size `GType` reports.
    #[must_use]
    pub fn with_allocated_bytes(self, bytes: usize) -> Self {
        self.inner.allocated_bytes.set(Some(bytes));

        self
    }

    /// Records the layout of the instance a codec decoded: its size, when its descriptor declares
    /// one, and whether it holds plain values only.
    #[must_use]
    pub fn with_declared_layout(self, bytes: Option<usize>, value_safe: bool) -> Self {
        let handle = match bytes {
            Some(bytes) => self.with_allocated_bytes(bytes),
            None => self,
        };

        handle.with_value_safety(value_safe)
    }

    #[must_use]
    pub fn allocated_bytes(&self) -> Option<usize> {
        self.inner.allocated_bytes.get()
    }

    /// Records whether the memory behind the handle holds plain values only, with no pointer and
    /// no `GType`: a block `alloc` made without a type, or a record whose descriptor marks its
    /// layout value-safe. Only such memory is open to the public field accessors.
    #[must_use]
    pub fn with_value_safety(self, value_safe: bool) -> Self {
        self.inner.value_safe.set(value_safe);

        self
    }

    #[must_use]
    pub fn is_value_safe(&self) -> bool {
        self.inner.value_safe.get()
    }

    /// Records what JavaScript may do with the memory behind the handle.
    #[must_use]
    pub fn with_access(self, access: Access) -> Self {
        self.inner.access.set(access);

        self
    }

    #[must_use]
    pub fn access(&self) -> Access {
        self.inner.access.get()
    }

    /// Rejects a field write into memory that belongs to a library rather than to GTKX.
    pub(crate) fn check_writable(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            self.access() == Access::Writable,
            "{} is memory a library owns, so its fields are read-only",
            self.description()
        );

        Ok(())
    }

    /// Rejects passing a view of memory the library declares `const` to a parameter that takes the
    /// record without `const`, through which the callee may write it.
    pub(crate) fn check_mutable(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            self.access() != Access::Const,
            "{} is memory a library lends as `const`, so it cannot be passed where the record is \
             taken without `const`",
            self.description()
        );

        Ok(())
    }

    /// Whether a call may release the record behind the handle. A view of memory a library keeps
    /// is not releasable, since releasing it would free what the library still uses.
    #[must_use]
    pub(crate) fn is_releasable(&self) -> bool {
        self.access() == Access::Writable
    }

    /// Records the type the handle's memory was allocated for or a codec decoded it as, such as
    /// `Gst.ClockID` or a record's, so that a call expecting another type refuses it.
    #[must_use]
    pub fn with_declared_type(self, type_: Option<DeclaredType>) -> Self {
        if let Some(type_) = type_ {
            self.inner
                .declared_type
                .set(type_)
                .expect("a handle declares its type once, when it is built");
        }

        self
    }

    #[must_use]
    pub fn declared_type(&self) -> Option<&DeclaredType> {
        self.inner.declared_type.get()
    }

    /// Rejects a handle whose memory may hold a pointer or a `GType`, where a value read could
    /// return an address and a value write could plant one.
    pub(crate) fn check_value_safe(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            self.is_value_safe(),
            "{} may hold pointers, so only its generated field accessors can read or write it",
            self.description()
        );

        Ok(())
    }

    /// Counts `bytes` of native memory the instance keeps alive toward the garbage collector's
    /// external memory, until the last clone of this handle is released.
    pub fn report_external_memory(&self, bytes: i64) -> napi::Result<()> {
        self.inner.external_memory.add(bytes)
    }

    /// Rejects a range that does not lie inside the memory the handle records the size of, and
    /// any range at all on a handle that records no size, since nothing then bounds it.
    pub(crate) fn check_range(&self, offset: usize, size: usize) -> anyhow::Result<()> {
        let Some(available) = self.allocated_bytes() else {
            anyhow::bail!("{}", self.unsized_reason());
        };
        let end = offset
            .checked_add(size)
            .ok_or_else(|| anyhow::anyhow!("memory range exceeds the address space"))?;
        anyhow::ensure!(
            end <= available,
            "bytes {offset}..{end} lie outside the {available} bytes of {}",
            self.description()
        );

        Ok(())
    }

    /// Why the handle records no size, saying what it references.
    fn unsized_reason(&self) -> String {
        match &self.inner.kind {
            HandleKind::Object { .. } => format!(
                "{} keeps its instance fields private, so they cannot be read or written",
                self.description()
            ),
            HandleKind::CallbackData { .. } | HandleKind::Pointer { .. } => format!(
                "{} is opaque, so its memory cannot be read or written",
                self.description()
            ),
            _ => format!(
                "{} has no known layout, so its memory cannot be read or written",
                self.description()
            ),
        }
    }

    /// Names what the handle references, for an error message.
    fn description(&self) -> String {
        match &self.inner.kind {
            HandleKind::Object { .. } => self.as_gobject_ptr().map_or_else(
                || "a GObject instance".to_owned(),
                |object| {
                    // SAFETY: `as_gobject_ptr` yields only a live instance, whose type name GLib
                    // keeps for the life of the process.
                    let name = unsafe {
                        std::ffi::CStr::from_ptr(glib::gobject_ffi::g_type_name_from_instance(
                            object.cast(),
                        ))
                    };
                    format!("a {} instance", name.to_string_lossy())
                },
            ),
            HandleKind::Boxed(boxed) => boxed.type_().map_or_else(
                || "a boxed value".to_owned(),
                |type_| format!("a {type_} value"),
            ),
            HandleKind::Fundamental(_) => "a fundamental instance".to_owned(),
            HandleKind::Struct { .. } | HandleKind::Borrowed { .. } => "a native record".to_owned(),
            HandleKind::Static(_) => "a class structure".to_owned(),
            HandleKind::CallbackData { .. } => "callback user data".to_owned(),
            HandleKind::OwnedOpaque(_) | HandleKind::Pointer { .. } => {
                "a native pointer".to_owned()
            }
            HandleKind::Function { .. } => "a native function".to_owned(),
            HandleKind::Field { owner, .. } => format!("a field of {}", owner.description()),
        }
    }

    /// Names what the handle references, by its declared type when it has one, for an error that
    /// refuses it as a value of the wrong type.
    #[must_use]
    pub fn type_description(&self) -> String {
        self.declared_type()
            .map_or_else(|| self.description(), |type_| format!("a {type_} value"))
    }

    /// A handle over memory that stays alive for the rest of the process, such as a registered
    /// type's class struct. Nothing owns the memory through the handle, and no borrow scope ever
    /// ends the borrow.
    #[must_use]
    pub fn process_static(ptr: *mut c_void) -> Self {
        HandleKind::Static(ptr).into()
    }

    /// A handle over the `size` bytes `offset` bytes into `owner`, aliasing the owner's memory
    /// instead of copying it, and holding the owner alive for as long as the field handle exists.
    /// `value_safe` says whether the field's own layout holds plain values only.
    #[must_use]
    pub fn field(owner: &Self, offset: usize, size: usize, value_safe: bool) -> Self {
        let handle: Self = HandleKind::Field {
            owner: owner.clone(),
            offset,
        }
        .into();

        handle
            .with_allocated_bytes(size)
            .with_value_safety(value_safe)
            .with_access(owner.access())
    }

    /// Keeps the instance `owner` references alive for as long as this handle exists, for memory
    /// that may point into that instance without holding it: through a reference of its own where
    /// `owner` can give one, and otherwise through `owner` itself, which keeps alive what it keeps.
    /// An instance lent for the length of one call still lives only as long as its lender decides,
    /// so this handle ends with it, unless it is a boxed instance, which holds memory of its own.
    pub fn keep_alive(&self, owner: &Self) {
        let kept = owner.retain_owned().unwrap_or_else(|_| {
            if !matches!(self.inner.kind, HandleKind::Boxed(_)) {
                owner.memory_owner().track_dependent(self);
            }
            owner.clone()
        });
        self.inner.kept_alive.borrow_mut().push(kept);
    }

    /// Keeps `owner` alive as [`Handle::keep_alive`] does, for a record that may point into the
    /// record `owner` lies in, such as one a call filled in storage the caller provided or returned
    /// without a copy: when that record is released, or ends with the call it was lent for, this
    /// handle ends with it.
    pub fn keep_alive_within(&self, owner: &Self) {
        let kept = owner.retain_owned().unwrap_or_else(|_| owner.clone());
        self.inner.kept_alive.borrow_mut().push(kept);
        owner.memory_owner().track_dependent(self);
    }

    /// The handle whose memory this one lies in: the record a field or pointer handle reaches into,
    /// or the handle itself.
    fn memory_owner(&self) -> &Self {
        match &self.inner.kind {
            HandleKind::Field { owner, .. } | HandleKind::Pointer { owner, .. } => {
                owner.memory_owner()
            }
            _ => self,
        }
    }

    /// Records `dependent` as memory that may point into this record, so that it ends when this
    /// record is released or its borrow ends. An object is left out: it is never released early.
    /// Entries whose memory is gone are dropped whenever the list would grow.
    fn track_dependent(&self, dependent: &Self) {
        if matches!(self.inner.kind, HandleKind::Object { .. }) {
            return;
        }

        let mut dependents = self.inner.dependents.borrow_mut();
        if dependents.len() == dependents.capacity() {
            dependents.retain(|entry| entry.strong_count() > 0);
        }
        dependents.push(Rc::downgrade(&dependent.inner));
    }

    /// Releases every record that may point into this one, and every record that may point into
    /// those, for the same `reason`, so that none of them reaches memory this one no longer holds.
    fn release_dependents(&self, reason: Release) {
        let mut pending = vec![Rc::clone(&self.inner)];
        while let Some(inner) = pending.pop() {
            for dependent in inner
                .dependents
                .take()
                .iter()
                .filter_map(std::rc::Weak::upgrade)
            {
                if dependent.released.get().is_none() {
                    dependent.released.set(Some(reason));
                    pending.push(dependent);
                }
            }
        }
    }

    /// The store that adopts allocations written into this handle's fields, paired with the byte
    /// offset this handle sits at inside it.
    #[must_use]
    pub fn field_store(&self) -> Option<(&FieldStore, usize)> {
        match &self.inner.kind {
            HandleKind::Struct { .. } => Some((&self.inner.fields, 0)),
            HandleKind::Field { owner, offset } => {
                let (store, base) = owner.field_store()?;

                Some((store, base + offset))
            }
            _ => None,
        }
    }

    #[must_use]
    pub fn decoded_gobject(object: glib::Object) -> Self {
        let ptr = object.as_ptr().cast::<c_void>();
        let (lifetime, weak) = ObjectLifetime::track(&object);
        let handle: Self = HandleKind::Object {
            ptr: Cell::new(ptr),
            owned: Cell::new(Some(object)),
            lent: false,
            lifetime: Some(lifetime),
            weak,
            wrapper: RefCell::new(std::rc::Weak::new()),
        }
        .into();
        handle.track_reference_holder();
        handle
    }

    fn track_reference_holder(&self) {
        REFERENCE_HOLDERS.with_borrow_mut(|holders| {
            holders.insert(Rc::as_ptr(&self.inner) as usize, Rc::downgrade(&self.inner));
        });
    }

    /// A handle over a `GObject` that owns no reference to it, for a pointer the caller only keeps
    /// alive for the duration of one call, such as the instance a class vtable slot receives while
    /// `GObject` is tearing it down and taking a reference is no longer allowed. Built inside a
    /// [`BorrowScope`], it joins that scope, so nothing reaches the instance once the call returns.
    #[must_use]
    pub fn borrowed_gobject(gobject_ptr: *mut glib::gobject_ffi::GObject) -> Self {
        let handle: Self = HandleKind::Object {
            ptr: Cell::new(gobject_ptr.cast::<c_void>()),
            owned: Cell::new(None),
            lent: true,
            lifetime: None,
            weak: Arc::new(glib::SendWeakRef::default()),
            wrapper: RefCell::new(std::rc::Weak::new()),
        }
        .into();

        record_borrow(&handle);

        handle
    }

    /// Ends the handle's reference to its instance, so every later read or write through it,
    /// through any field aliasing it, and through any record that may point into it, other than a
    /// boxed instance, which holds memory of its own, is rejected instead of touching memory whose
    /// validity has run out. Call it on every handle a [`BorrowScope`] returns once the lender
    /// takes its memory away.
    pub fn invalidate(&self) {
        self.inner.invalidated.set(true);

        if let HandleKind::Object { ptr, .. } = &self.inner.kind {
            ptr.set(std::ptr::null_mut());
        }

        for dependent in self
            .inner
            .dependents
            .take()
            .into_iter()
            .filter_map(|dependent| dependent.upgrade())
            .filter(|dependent| !matches!(dependent.kind, HandleKind::Boxed(_)))
        {
            Self { inner: dependent }.invalidate();
        }
    }

    /// Ends the handle now instead of when JavaScript collects it. An owned boxed value is freed
    /// through its free function, while a plain struct stays allocated until it is collected and a
    /// borrowed value's borrow ends; either way every later use through the handle, or through a
    /// field aliasing it, is rejected, and so is every later use of a record that may point into
    /// it: one a call filled from it or returned from it without a copy. Ending a handle that has
    /// already ended is harmless. A value an operation still in progress is using is refused, as is
    /// any other kind of handle, whose lifetime stays with the garbage collector. `reason` says
    /// why, and every later use of the handle or of those records reports it.
    pub fn release(&self, reason: Release) -> anyhow::Result<()> {
        if self.is_invalidated() {
            return Ok(());
        }

        anyhow::ensure!(
            self.inner.record_leases.get() == 0,
            "A value that a native operation still in progress is using cannot be released"
        );

        match &self.inner.kind {
            HandleKind::Boxed(boxed) => {
                self.inner.released.set(Some(reason));
                boxed.free();
            }
            HandleKind::Struct { .. } | HandleKind::Borrowed { .. } => {
                self.inner.released.set(Some(reason));
            }
            _ => anyhow::bail!(
                "Only a boxed value, a plain struct or a borrowed value can be released early; this handle is released when it is collected"
            ),
        }

        self.release_dependents(reason);

        self.inner.external_memory.release();

        Ok(())
    }

    /// Why an ended handle can no longer be used: it was released on request or as the application
    /// quit, its borrow is over, its single call was made, or its object was released as the
    /// application quit. A wrapper JavaScript still reaches keeps its object alive until `quit`
    /// releases it, so before then an object handle that is not lent ends only once its wrapper
    /// was collected, while JavaScript kept the handle alone.
    #[must_use]
    pub fn ended_reason(&self) -> &'static str {
        match self.inner.released.get() {
            Some(Release::Early) => return RELEASED_HANDLE,
            Some(Release::AtExit) => return VALUE_RELEASED_AT_EXIT,
            None => {}
        }

        match &self.inner.kind {
            HandleKind::Function { once: true, .. } => CALLED_ONCE,
            HandleKind::Field { owner, .. }
            | HandleKind::Pointer { owner, .. }
            | HandleKind::Function {
                owner: Some(owner), ..
            } => owner.ended_reason(),
            HandleKind::Object { lent: true, .. } => LENT_INSTANCE,
            HandleKind::Object { lent: false, .. } if QUITTING.get() => OBJECT_RELEASED_AT_EXIT,
            HandleKind::Object { lent: false, .. } => COLLECTED_OBJECT,
            _ => LENT_MEMORY,
        }
    }

    #[must_use]
    pub fn is_invalidated(&self) -> bool {
        if self.inner.invalidated.get() || self.inner.released.get().is_some() {
            return true;
        }

        match &self.inner.kind {
            HandleKind::Object { ptr, lifetime, .. } => {
                ptr.get().is_null()
                    || lifetime
                        .as_ref()
                        .is_some_and(|ended| ended.load(Ordering::Acquire))
            }
            HandleKind::Field { owner, .. } | HandleKind::Pointer { owner, .. } => {
                owner.is_invalidated()
            }
            HandleKind::Function { owner, .. } => {
                owner.as_ref().is_some_and(Handle::is_invalidated)
            }
            _ => false,
        }
    }

    /// What kind of instance the handle references, for a codec deciding whether the value it was
    /// passed is one it can marshal at all.
    #[must_use]
    pub fn class(&self) -> HandleClass {
        match &self.inner.kind {
            HandleKind::Object { .. } => HandleClass::Object,
            HandleKind::Boxed(_) => HandleClass::Boxed,
            HandleKind::Fundamental(_) => HandleClass::Fundamental,
            HandleKind::Struct { .. } => HandleClass::Struct,
            HandleKind::Borrowed { .. }
            | HandleKind::OwnedOpaque(_)
            | HandleKind::Static(_)
            | HandleKind::Field { .. }
            | HandleKind::Pointer { .. }
            | HandleKind::CallbackData { .. } => HandleClass::Opaque,
            HandleKind::Function { .. } => HandleClass::Function,
        }
    }

    /// The `GType` a boxed handle was built with, or `None` for a handle that records none.
    #[must_use]
    pub fn boxed_type(&self) -> Option<glib::Type> {
        match &self.inner.kind {
            HandleKind::Boxed(boxed) => boxed.type_(),
            _ => None,
        }
    }

    /// The release function a fundamental handle holds, which identifies the fundamental family its
    /// instance belongs to without reading anything through the pointer.
    #[must_use]
    pub fn fundamental_unref_fn(&self) -> Option<UnrefFn> {
        match &self.inner.kind {
            HandleKind::Fundamental(fundamental) => fundamental.unref_fn(),
            _ => None,
        }
    }

    #[must_use]
    pub fn as_gobject_ptr(&self) -> Option<*mut glib::gobject_ffi::GObject> {
        if self.is_invalidated() {
            return None;
        }

        let HandleKind::Object { ptr, .. } = &self.inner.kind else {
            return None;
        };

        let ptr = ptr.get();

        (!ptr.is_null()).then(|| ptr.cast::<glib::gobject_ffi::GObject>())
    }

    /// The fundamental instance a handle references, or `None` once its borrow has ended. An
    /// invalidated handle keeps the pointer it was built over, so the check is what stops a reader
    /// from reaching memory a C caller only lent for the length of one invocation.
    #[must_use]
    pub fn as_fundamental(&self) -> Option<&Fundamental> {
        if self.is_invalidated() {
            return None;
        }

        let HandleKind::Fundamental(fundamental) = &self.inner.kind else {
            return None;
        };

        (!fundamental.as_ptr().is_null()).then_some(fundamental)
    }

    #[must_use]
    pub fn as_fundamental_ptr(&self) -> Option<*mut c_void> {
        self.as_fundamental().map(Fundamental::as_ptr)
    }

    /// Transfers the owned reference to the caller, which becomes responsible for releasing it.
    #[must_use]
    pub fn take_owned(&self) -> Option<glib::Object> {
        match &self.inner.kind {
            HandleKind::Object { owned, .. } => owned.take(),
            _ => None,
        }
    }

    pub(crate) fn track_wrapper(&self, wrapper: &Rc<crate::value::wrapper::WrapperHandle>) {
        if let HandleKind::Object { wrapper: slot, .. } = &self.inner.kind {
            slot.replace(Rc::downgrade(wrapper));
        }
    }

    /// Takes a reference to the object for one operation, or returns `None` for an object that lives
    /// that long without one: one a callback was lent, or one being finalized, which takes no
    /// reference and outlives the override that reaches it.
    pub(crate) fn acquire_lease(&self) -> anyhow::Result<Option<glib::Object>> {
        anyhow::ensure!(!self.is_invalidated(), "{}", self.ended_reason());
        match &self.inner.kind {
            HandleKind::Object { lent: true, .. } => Ok(None),
            HandleKind::Object {
                ptr,
                owned,
                weak,
                wrapper,
                ..
            } => {
                let held = owned.take();
                let acquired = held.clone();
                owned.set(held);
                if let Some(object) = acquired {
                    return Ok(Some(object));
                }
                let wrapper = wrapper.borrow().upgrade();
                let holds_toggle = wrapper
                    .as_ref()
                    .is_some_and(|wrapper| wrapper.holds_toggle());
                if !holds_toggle && let Some(object) = weak.upgrade() {
                    return Ok(Some(object));
                }
                anyhow::ensure!(
                    holds_toggle || wrapper.is_some_and(|wrapper| wrapper.is_reachable()),
                    "{}",
                    self.ended_reason()
                );
                let gobject = ptr.get().cast::<glib::gobject_ffi::GObject>();
                // SAFETY: the wrapper's toggle reference, which only this thread gives up, or its
                // reachable wrapper keeps the object alive.
                unsafe {
                    if is_finalizing(gobject) {
                        return Ok(None);
                    }
                    Ok(Some(glib::translate::from_glib_full(
                        glib::gobject_ffi::g_object_ref(gobject),
                    )))
                }
            }
            HandleKind::Field { owner, .. }
            | HandleKind::Pointer { owner, .. }
            | HandleKind::Function {
                owner: Some(owner), ..
            } => owner.acquire_lease(),
            _ => Ok(None),
        }
    }

    /// Leases the object through the toggle reference its wrapper holds, or returns `None` when no
    /// wrapper holds one.
    fn lease_wrapper(&self) -> Option<WrapperLease> {
        match &self.inner.kind {
            HandleKind::Object {
                lent: false,
                ptr,
                wrapper,
                ..
            } => {
                let wrapper = wrapper.borrow().upgrade()?;
                // SAFETY: `track_wrapper` recorded the wrapper of the object at `ptr`.
                unsafe { WrapperLease::take(wrapper, ptr.get().cast()) }
            }
            HandleKind::Field { owner, .. }
            | HandleKind::Pointer { owner, .. }
            | HandleKind::Function {
                owner: Some(owner), ..
            } => owner.lease_wrapper(),
            _ => None,
        }
    }

    pub(crate) fn retain_lease(&self) -> anyhow::Result<()> {
        anyhow::ensure!(!self.is_invalidated(), "{}", self.ended_reason());
        if let Some(wrapper) = self.lease_wrapper() {
            LeaseScope::retain_wrapper(wrapper)?;
        } else if let Some(object) = self.acquire_lease()? {
            LeaseScope::retain(object)?;
        }
        if let Some(record) = self.acquire_record_lease()? {
            LeaseScope::retain_record(record)?;
        }
        Ok(())
    }

    pub(crate) fn acquire_record_lease(&self) -> anyhow::Result<Option<RecordLease>> {
        anyhow::ensure!(!self.is_invalidated(), "{}", self.ended_reason());
        match &self.inner.kind {
            HandleKind::Struct { .. } | HandleKind::Boxed(_) => Ok(Some(RecordLease::new(self))),
            HandleKind::Field { owner, .. }
            | HandleKind::Pointer { owner, .. }
            | HandleKind::Function {
                owner: Some(owner), ..
            } => owner.acquire_record_lease(),
            _ => Ok(None),
        }
    }

    /// Releases the reference the handle owns, for a caller that wants the handle to stop holding
    /// its instance alive rather than to take the instance over.
    pub fn release_owned(&self) {
        if let Some(object) = self.take_owned() {
            surface::release(object);
        }
    }

    #[must_use]
    pub fn as_ptr(&self) -> *mut c_void {
        if self.is_invalidated() {
            return std::ptr::null_mut();
        }

        match &self.inner.kind {
            HandleKind::Object { ptr, .. } | HandleKind::Struct { ptr, .. } => ptr.get(),
            HandleKind::Borrowed { ptr, .. }
            | HandleKind::OwnedOpaque(ptr)
            | HandleKind::Static(ptr)
            | HandleKind::Pointer { ptr, .. }
            | HandleKind::Function { ptr, .. }
            | HandleKind::CallbackData { ptr, .. } => *ptr,
            HandleKind::Boxed(boxed) => boxed.as_ptr(),
            HandleKind::Fundamental(fundamental) => fundamental.as_ptr(),
            HandleKind::Field { owner, offset } => {
                let owner_ptr = owner.as_ptr();

                if owner_ptr.is_null() {
                    owner_ptr
                } else {
                    owner_ptr.wrapping_byte_add(*offset)
                }
            }
        }
    }

    #[must_use]
    pub fn size_hint(&self) -> i64 {
        match self.inner.kind {
            HandleKind::Object { .. } => GOBJECT_SIZE_HINT,
            HandleKind::Boxed(_) => Boxed::SIZE_HINT,
            HandleKind::Fundamental(_) => Fundamental::SIZE_HINT,
            HandleKind::Struct { .. } => STRUCT_SIZE_HINT,
            HandleKind::Borrowed { .. }
            | HandleKind::OwnedOpaque(_)
            | HandleKind::Static(_)
            | HandleKind::Field { .. }
            | HandleKind::Pointer { .. }
            | HandleKind::Function { .. }
            | HandleKind::CallbackData { .. } => 0,
        }
    }
}

impl Drop for HandleInner {
    fn drop(&mut self) {
        let is_tracked = match &self.kind {
            HandleKind::Object { .. } => true,
            HandleKind::Boxed(boxed) => boxed.is_gvalue(),
            _ => false,
        };
        if is_tracked {
            let key = std::ptr::from_ref(self) as usize;
            let _ = REFERENCE_HOLDERS.try_with(|holders| holders.borrow_mut().remove(&key));
        }
    }
}

/// Drops the object references that handles only JavaScript holds still keep: the reference an
/// object handle owns, such as the one a decoded return value leaves for garbage collection when
/// its object already has a wrapper, and the contents of a `GObject.Value`, which is freed. An
/// object handle stays usable while its object lives; a freed value's handle reports that it was
/// released at exit.
pub(crate) fn release_unshared_reference_holders() {
    let handles: Vec<_> = REFERENCE_HOLDERS.with_borrow(|holders| {
        holders
            .values()
            .filter_map(std::rc::Weak::upgrade)
            .collect()
    });
    for inner in handles {
        if Rc::strong_count(&inner) != 2 {
            continue;
        }
        let handle = Handle { inner };
        if matches!(handle.inner.kind, HandleKind::Boxed(_)) {
            let _ = handle.release(Release::AtExit);
        } else {
            handle.release_owned();
        }
    }
}

impl Drop for HandleKind {
    fn drop(&mut self) {
        match self {
            Self::Object { owned, .. } => {
                if let Some(object) = owned.take() {
                    crate::host::release_queue::defer(move || surface::release(object));
                }
            }
            Self::CallbackData { ptr, destroy } => unsafe { destroy(*ptr) },
            Self::Struct { ptr, free_fn } => {
                let ptr = ptr.get();
                if ptr.is_null() {
                    return;
                }
                unsafe {
                    match free_fn.get() {
                        Some(free_fn) => free_fn(ptr),
                        None => glib::ffi::g_free(ptr),
                    }
                }
            }
            _ => {}
        }
    }
}
