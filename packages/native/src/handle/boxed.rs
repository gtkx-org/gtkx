use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::c_void;

use ::libffi::{low as libffi_low, middle as libffi};
use glib::translate::IntoGlib as _;

pub type BoxedFreeFn = unsafe extern "C" fn(*mut c_void);

/// A closure that frees values of one boxed type, and the type it frees them as.
type FreeClosure = (&'static glib::ffi::GType, &'static libffi::Closure<'static>);

thread_local! {
    /// The free closure of each boxed type made so far. Each lives as long as the process, since
    /// a container may call it for as long as it holds a value.
    static FREE_CLOSURES: RefCell<HashMap<glib::ffi::GType, FreeClosure>> =
        RefCell::new(HashMap::new());
}

unsafe extern "C" fn free_boxed(
    _cif: &libffi_low::ffi_cif,
    _result: &mut u64,
    args: *const *const c_void,
    type_: &glib::ffi::GType,
) {
    // SAFETY: the closure's only argument is the value to free, a pointer.
    let ptr = unsafe { *(*args).cast::<*mut c_void>() };
    if !ptr.is_null() {
        // SAFETY: a container calls its free function with a value it holds, which is of the
        // type this closure was made for.
        unsafe { glib::gobject_ffi::g_boxed_free(*type_, ptr) };
    }
}

#[derive(Debug)]
pub struct Boxed {
    ptr: Cell<*mut c_void>,
    type_: Option<glib::Type>,
    free_fn: Cell<Option<BoxedFreeFn>>,
}

impl Drop for Boxed {
    fn drop(&mut self) {
        self.free();
    }
}

impl Boxed {
    pub(crate) const SIZE_HINT: i64 = 256;

    pub fn from_glib_full(type_: glib::Type, ptr: *mut c_void) -> Self {
        Self {
            ptr: Cell::new(ptr),
            type_: Some(type_),
            free_fn: Cell::new(None),
        }
    }

    pub fn from_glib_full_with_free_fn(ptr: *mut c_void, free_fn: BoxedFreeFn) -> Self {
        Self {
            ptr: Cell::new(ptr),
            type_: None,
            free_fn: Cell::new(Some(free_fn)),
        }
    }

    pub(crate) unsafe fn boxed_copy(type_: glib::Type, ptr: *mut c_void) -> *mut c_void {
        unsafe { glib::gobject_ffi::g_boxed_copy(type_.into_glib(), ptr.cast_const()) }
    }

    /// A function that frees a value of `type_` given the value alone, as the free function of a
    /// container must. `GLib` frees a boxed value only given its type as well, so each type gets a
    /// closure that lives as long as the process.
    pub(crate) fn free_fn_for(type_: glib::Type) -> BoxedFreeFn {
        let (_, closure) = FREE_CLOSURES.with_borrow_mut(|closures| {
            *closures
                .entry(type_.into_glib())
                .or_insert_with_key(|&type_| {
                    let type_: &'static glib::ffi::GType = Box::leak(Box::new(type_));
                    let closure = libffi::Closure::new(
                        libffi::Cif::new([libffi::Type::pointer()], libffi::Type::void()),
                        free_boxed,
                        type_,
                    );
                    (type_, Box::leak(Box::new(closure)))
                })
        });
        // SAFETY: the closure takes one pointer and returns nothing, as `BoxedFreeFn` does, and
        // it is never freed.
        unsafe { std::mem::transmute::<unsafe extern "C" fn(), BoxedFreeFn>(*closure.code_ptr()) }
    }

    /// # Safety
    ///
    /// `type_` must be a registered `GBoxed` type and `ptr` must be a non-null pointer to a live
    /// value of exactly that type, valid for the duration of the call: this copies through
    /// `g_boxed_copy`, which dereferences it. The copy is owned by the returned `Boxed` and freed
    /// with `g_boxed_free` on drop, so the caller keeps ownership of `ptr` itself.
    pub unsafe fn from_glib_none(type_: glib::Type, ptr: *mut c_void) -> Self {
        let cloned_ptr = unsafe { Self::boxed_copy(type_, ptr) };
        Self::from_glib_full(type_, cloned_ptr)
    }

    #[inline]
    #[must_use]
    pub fn as_ptr(&self) -> *mut c_void {
        self.ptr.get()
    }

    /// Gives the value up to a call that takes it over, leaving nothing for the drop to free.
    pub(super) fn forget(&self) {
        self.ptr.set(std::ptr::null_mut());
    }

    /// Frees only the memory of the value from now on, and nothing the value holds.
    pub(super) fn release_storage_only(&self) {
        self.free_fn.set(Some(glib::ffi::g_free));
    }

    /// Frees the value now rather than on drop, leaving nothing for the drop to free again.
    pub(super) fn free(&self) {
        let ptr = self.ptr.replace(std::ptr::null_mut());
        if ptr.is_null() {
            return;
        }
        unsafe {
            match self.free_fn.get() {
                Some(free_fn) => free_fn(ptr),
                None => {
                    if let Some(type_) = self.type_ {
                        glib::gobject_ffi::g_boxed_free(type_.into_glib(), ptr);
                    }
                }
            }
        }
    }

    #[must_use]
    pub fn type_(&self) -> Option<glib::Type> {
        self.type_
    }

    /// Whether the value is a `GValue`, which can hold references to other instances.
    pub(super) fn is_gvalue(&self) -> bool {
        self.type_.is_some_and(|type_| {
            type_.into_glib() == unsafe { glib::gobject_ffi::g_value_get_type() }
        })
    }
}
