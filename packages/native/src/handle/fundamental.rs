use std::cell::{Cell, OnceCell, RefCell};
use std::collections::HashMap;
use std::ffi::{c_uint, c_void};
use std::rc::{Rc, Weak};

pub type UnrefFn = unsafe extern "C" fn(*mut c_void);
pub type RefFn = unsafe extern "C" fn(*mut c_void) -> *mut c_void;

thread_local! {
    static INSTANCE_KEYS: RefCell<HashMap<usize, Weak<InstanceKey>>> = RefCell::new(HashMap::new());
    static LAST_INSTANCE_KEY: Cell<i64> = const { Cell::new(0) };
}

/// A number identifying one instance for as long as an owned wrapper of it holds the key. Numbers are
/// assigned in sequence and never reused, so a key cannot match a later instance at the same
/// address.
#[derive(Debug)]
struct InstanceKey {
    address: usize,
    value: i64,
}

impl InstanceKey {
    fn acquire(ptr: *mut c_void) -> Rc<Self> {
        let address = ptr as usize;
        INSTANCE_KEYS.with_borrow_mut(|keys| {
            if let Some(key) = keys.get(&address).and_then(Weak::upgrade) {
                return key;
            }
            let value = LAST_INSTANCE_KEY.get() + 1;
            LAST_INSTANCE_KEY.set(value);
            let key = Rc::new(Self { address, value });
            keys.insert(address, Rc::downgrade(&key));
            key
        })
    }

    fn find(ptr: *mut c_void) -> Option<i64> {
        INSTANCE_KEYS.with_borrow(|keys| {
            keys.get(&(ptr as usize))
                .and_then(Weak::upgrade)
                .map(|key| key.value)
        })
    }
}

impl Drop for InstanceKey {
    fn drop(&mut self) {
        let _ = INSTANCE_KEYS.try_with(|keys| {
            let mut keys = keys.borrow_mut();
            if keys
                .get(&self.address)
                .is_some_and(|key| key.strong_count() == 0)
            {
                keys.remove(&self.address);
            }
        });
    }
}

/// Whether a param spec is floating. `GLib` has no accessor for the flag: it keeps it among the
/// flags packed into the spec's `qdata` datalist, where `g_param_spec_init` sets it with
/// `g_datalist_set_flags` as `PARAM_FLOATING_FLAG`, which `gparam.c` defines as 2, and where its
/// sink clears it, so it is read with the public `g_datalist_get_flags`.
unsafe fn is_floating_param_spec(pspec: *mut glib::gobject_ffi::GParamSpec) -> bool {
    const PARAM_FLOATING_FLAG: c_uint = 0x2;
    // SAFETY: the caller passes a live spec. `qdata` is a field of the public `GParamSpec` layout
    // that every subclass embeds, and `g_datalist_get_flags` reads it atomically, as `GLib`'s own
    // sink changes it.
    (unsafe { glib::ffi::g_datalist_get_flags(&raw mut (*pspec).qdata) } & PARAM_FLOATING_FLAG) != 0
}

/// Takes a floating instance's floating reference as the real one a transfer transfers, as
/// `acquire_decoded_ref` does for an object. GIR cannot mark a return as floating, so whether a
/// `GVariant` or `GParamSpec` received in full floats is read from the instance. A non-floating
/// instance keeps the reference it was passed, and either way the wrapper owns one real reference.
unsafe fn take_floating_ref(ptr: *mut c_void, unref_fn: UnrefFn) {
    let variant_unref: unsafe extern "C" fn(*mut glib::ffi::GVariant) = glib::ffi::g_variant_unref;
    let param_spec_unref: unsafe extern "C" fn(*mut glib::gobject_ffi::GParamSpec) =
        glib::gobject_ffi::g_param_spec_unref;
    if std::ptr::fn_addr_eq(unref_fn, variant_unref) {
        unsafe { glib::ffi::g_variant_take_ref(ptr.cast()) };
    } else if std::ptr::fn_addr_eq(unref_fn, param_spec_unref)
        && unsafe { is_floating_param_spec(ptr.cast()) }
    {
        // SAFETY: sinking a floating spec clears its flag without taking another reference.
        unsafe { glib::gobject_ffi::g_param_spec_ref_sink(ptr.cast()) };
    }
}

#[derive(Debug)]
pub struct Fundamental {
    ptr: *mut c_void,
    owned: bool,
    unref_fn: Option<UnrefFn>,
    key: OnceCell<Rc<InstanceKey>>,
}

impl Fundamental {
    pub(crate) const SIZE_HINT: usize = 128;

    /// # Safety
    ///
    /// This takes ownership of one reference to `ptr`, so `ptr` must either be null or a valid
    /// pointer to a live fundamental instance whose reference the caller is transferring. If
    /// `unref_fn` is `Some`, it must be the release function for that exact instance type; it is
    /// called once on drop, and the caller must not release the transferred reference itself.
    pub unsafe fn from_glib_full(ptr: *mut c_void, unref_fn: Option<UnrefFn>) -> Self {
        if !ptr.is_null()
            && let Some(unref_fn) = unref_fn
        {
            // SAFETY: the caller transfers a reference to the live instance `ptr`, which
            // `unref_fn` releases.
            unsafe { take_floating_ref(ptr, unref_fn) };
        }
        Self {
            ptr,
            owned: true,
            unref_fn,
            key: OnceCell::new(),
        }
    }

    /// # Safety
    ///
    /// `ptr` must either be null or a valid pointer to a live fundamental instance that the caller
    /// keeps owning. `ref_fn` and `unref_fn`, when `Some`, must be the acquire and release
    /// functions for that exact instance type. With a `ref_fn` the wrapper takes its own reference
    /// and drops it later; without one it only borrows `ptr`, which must then outlive the wrapper.
    pub unsafe fn from_glib_none(
        ptr: *mut c_void,
        ref_fn: Option<RefFn>,
        unref_fn: Option<UnrefFn>,
    ) -> Self {
        if ptr.is_null() {
            return Self {
                ptr: std::ptr::null_mut(),
                owned: false,
                unref_fn,
                key: OnceCell::new(),
            };
        }

        let owned_ptr = ref_fn.map_or(ptr, |ref_fn| unsafe { ref_fn(ptr) });

        Self {
            ptr: owned_ptr,
            owned: ref_fn.is_some(),
            unref_fn,
            key: OnceCell::new(),
        }
    }

    #[inline]
    #[must_use]
    pub fn as_ptr(&self) -> *mut c_void {
        self.ptr
    }

    /// Whether the wrapper holds its own reference to the instance, keeping the pointer valid for
    /// as long as the wrapper exists.
    #[inline]
    #[must_use]
    pub fn is_owned(&self) -> bool {
        self.owned
    }

    /// The function that releases the instance, which identifies the fundamental family the value
    /// belongs to without dereferencing the pointer.
    #[inline]
    #[must_use]
    pub fn unref_fn(&self) -> Option<UnrefFn> {
        self.unref_fn
    }

    /// The number identifying the instance, which is the same for every wrapper of it while an owned
    /// wrapper holds it. A borrowed wrapper has a key only while an owned wrapper of the same
    /// instance holds one.
    #[must_use]
    pub fn key(&self) -> Option<i64> {
        if !self.owned {
            return InstanceKey::find(self.ptr);
        }

        Some(
            self.key
                .get_or_init(|| InstanceKey::acquire(self.ptr))
                .value,
        )
    }
}

impl Drop for Fundamental {
    fn drop(&mut self) {
        if self.owned
            && !self.ptr.is_null()
            && let Some(unref_fn) = self.unref_fn
        {
            unsafe { unref_fn(self.ptr) };
        }
    }
}
