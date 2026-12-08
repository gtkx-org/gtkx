use std::cell::{Cell, OnceCell, RefCell};
use std::collections::HashMap;
use std::ffi::c_void;
use std::rc::{Rc, Weak};

pub type UnrefFn = unsafe extern "C" fn(*mut c_void);
pub type RefFn = unsafe extern "C" fn(*mut c_void) -> *mut c_void;

thread_local! {
    static INSTANCE_KEYS: RefCell<HashMap<usize, Weak<InstanceKey>>> = RefCell::new(HashMap::new());
    static LAST_INSTANCE_KEY: Cell<i64> = const { Cell::new(0) };
}

/// A number naming one instance for as long as an owned wrapper of it holds the key. Numbers are
/// handed out in sequence and never reused, so a key cannot name a later instance at the same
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
            && unref_fn.is_some_and(|unref_fn| {
                let variant_unref: unsafe extern "C" fn(*mut glib::ffi::GVariant) =
                    glib::ffi::g_variant_unref;
                std::ptr::fn_addr_eq(unref_fn, variant_unref)
            })
        {
            unsafe { glib::ffi::g_variant_take_ref(ptr.cast()) };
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

    /// The function that releases the instance, which names the fundamental family the value
    /// belongs to without dereferencing the pointer.
    #[inline]
    #[must_use]
    pub fn unref_fn(&self) -> Option<UnrefFn> {
        self.unref_fn
    }

    /// The number naming the instance, which is the same for every wrapper of it while an owned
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
