use std::any::{TypeId, type_name};
use std::cell::RefCell;
use std::ffi::c_void;
use std::mem::MaybeUninit;
use std::ops::Deref;

use napi::bindgen_prelude::*;
use rustc_hash::FxHashMap;

thread_local! {
    /// The payloads of the live externals this addon created on this thread, with the types of their
    /// values.
    static PAYLOADS: RefCell<FxHashMap<*mut c_void, TypeId>> = RefCell::new(FxHashMap::default());
}

/// A native value a JavaScript external owns, dropped when the external is collected or its
/// environment ends.
///
/// napi's own `External` keeps the payloads of every thread in one locked map. JavaScript cannot
/// share an external between threads, so this one keeps those of each thread apart, without a lock.
/// Either way, an external of another addon is refused.
pub struct External<T: 'static> {
    size_hint: i64,
    value: T,
}

impl<T: 'static> External<T> {
    pub fn new(value: T) -> Self {
        Self::with_size_hint(value, 0)
    }

    /// Counts `size_hint` bytes toward the garbage collector's external memory for as long as the
    /// external exists.
    pub fn with_size_hint(value: T, size_hint: i64) -> Self {
        Self { size_hint, value }
    }

    /// Reads the external `value` holds, or `None` when it holds another kind of value.
    pub fn find(value: Unknown<'_>) -> Result<Option<&Self>> {
        let mut payload = MaybeUninit::<*mut c_void>::uninit();
        // SAFETY: `payload` is a valid slot for the pointer N-API reports.
        let status = unsafe {
            sys::napi_get_value_external(value.value().env, value.raw(), payload.as_mut_ptr())
        };
        if status == sys::Status::napi_invalid_arg {
            return Ok(None);
        }
        check_status!(status, "Failed to get external value")?;
        // SAFETY: N-API wrote the payload before it reported success.
        let payload = unsafe { payload.assume_init() };
        if PAYLOADS.with_borrow(|payloads| payloads.get(&payload) != Some(&TypeId::of::<T>())) {
            return Err(Self::mismatch());
        }
        // SAFETY: `to_napi_value` recorded the payload as an `External<T>`. It lives as long as the
        // external, and nothing takes an exclusive reference to it.
        Ok(Some(unsafe { &*payload.cast::<Self>() }))
    }

    pub fn read(value: Unknown<'_>) -> Result<&Self> {
        Self::find(value)?.ok_or_else(Self::mismatch)
    }

    fn mismatch() -> Error {
        Error::new(
            Status::InvalidArg,
            format!("Expected an External<{}>", type_name::<T>()),
        )
    }
}

impl<T: 'static> Deref for External<T> {
    type Target = T;

    fn deref(&self) -> &T {
        &self.value
    }
}

impl<T: 'static> TypeName for External<T> {
    fn type_name() -> &'static str {
        "External"
    }

    fn value_type() -> ValueType {
        ValueType::External
    }
}

impl<T: 'static> FromNapiRef for External<T> {
    unsafe fn from_napi_ref(env: sys::napi_env, value: sys::napi_value) -> Result<&'static Self> {
        // SAFETY: the caller passes a value of `env`.
        Self::read(unsafe { Unknown::from_napi_value(env, value)? })
    }
}

impl<T: 'static> ToNapiValue for External<T> {
    unsafe fn to_napi_value(env: sys::napi_env, external: Self) -> Result<sys::napi_value> {
        let size_hint = external.size_hint;
        let payload = Box::into_raw(Box::new(external));
        let mut value = std::ptr::null_mut();
        // SAFETY: `finalize` receives the payload once, and `value` is a valid slot for the
        // external N-API returns.
        let status = unsafe {
            sys::napi_create_external(
                env,
                payload.cast(),
                Some(finalize::<T>),
                std::ptr::null_mut(),
                &raw mut value,
            )
        };
        if let Err(error) = check_status!(status, "Failed to create an external value") {
            // SAFETY: N-API created no external, so the payload is still this function's.
            drop(unsafe { Box::from_raw(payload) });
            return Err(error);
        }
        PAYLOADS.with_borrow_mut(|payloads| payloads.insert(payload.cast(), TypeId::of::<T>()));
        Env::from_raw(env).adjust_external_memory(size_hint)?;

        Ok(value)
    }
}

unsafe extern "C" fn finalize<T: 'static>(
    env: sys::napi_env,
    payload: *mut c_void,
    _hint: *mut c_void,
) {
    let _ = PAYLOADS.try_with(|payloads| payloads.borrow_mut().remove(&payload));
    // SAFETY: N-API passes the payload of an external `to_napi_value` created, once.
    let external = unsafe { Box::from_raw(payload.cast::<External<T>>()) };
    let _ = Env::from_raw(env).adjust_external_memory(-external.size_hint);
}
