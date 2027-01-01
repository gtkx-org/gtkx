use std::cell::RefCell;
use std::collections::HashSet;
use std::ffi::c_void;

use crate::ffi::codec::{ArgumentRangeError, ArgumentTypeError};
use crate::handle::{Handle, NULL_HANDLE};

pub mod add_wrapper_handler;
pub mod alloc;
pub mod bind;
pub mod call;
pub mod clear_before_dispose;
pub mod clear_context_after_renderers;
pub mod closure;
pub mod defer_finalization;
pub mod descriptor;
pub mod external_memory;
pub mod field;
pub mod function;
pub mod fundamental_identity;
pub mod get_type;
pub mod get_wrapper;
pub mod init;
pub mod keep_instances;
pub mod keep_while_followed;
pub mod log_writer;
pub mod new_object;
pub mod quit;
pub mod read;
pub mod reference;
pub mod register_class;
pub mod release;
pub mod retain_wrapper;
pub mod run_waiting_callbacks;
pub mod set_wrapper;
pub mod set_wrapper_borrow;
pub mod signal;
pub mod surfaces_outlive_displays;
pub mod type_class;
pub mod value_pointer;
pub mod vtable;
pub mod write;

macro_rules! handle_newtype {
    ($name:ident, $ptr:ty, $size:expr) => {
        pub struct $name {
            ptr: $ptr,
            _lease: Option<glib::Object>,
        }

        impl ::napi::bindgen_prelude::FromNapiValue for $name {
            unsafe fn from_napi_value(
                env: ::napi::sys::napi_env,
                napi_val: ::napi::sys::napi_value,
            ) -> ::napi::Result<Self> {
                let external = $crate::value::read_handle(unsafe {
                    ::napi::bindgen_prelude::Unknown::from_napi_value(env, napi_val)?
                })?;
                let _scope = $crate::handle::LeaseScope::open();
                let lease =
                    $crate::api::native_result(stringify!($name), external.acquire_lease())?;
                Ok(Self {
                    ptr: $crate::api::handle_memory_range(external, 0, $size, stringify!($name))?
                        .cast(),
                    _lease: lease,
                })
            }
        }
    };
}
pub(crate) use handle_newtype;

/// Converts a result as [`native_result`] does, throwing a `TypeError` for an error that refuses a
/// value of the wrong type and a `RangeError` for one that refuses a length the memory it describes
/// cannot hold.
pub(crate) fn argument_native_result<T>(
    env: napi::Env,
    context: &str,
    result: anyhow::Result<T>,
) -> napi::Result<T> {
    match result {
        Err(error) if error.downcast_ref::<ArgumentTypeError>().is_some() => {
            let message = format!("Error during {context}: {error:#}");
            env.throw_type_error(&message, None)?;
            Err(napi::Error::new(napi::Status::PendingException, message))
        }
        Err(error) if error.downcast_ref::<ArgumentRangeError>().is_some() => {
            let message = format!("Error during {context}: {error:#}");
            env.throw_range_error(&message, None)?;
            Err(napi::Error::new(napi::Status::PendingException, message))
        }
        result => native_result(context, result),
    }
}

pub(crate) fn native_result<T>(context: &str, result: anyhow::Result<T>) -> napi::Result<T> {
    result.map_err(|error| {
        napi::Error::new(
            napi::Status::GenericFailure,
            format!("Error during {context}: {error:#}"),
        )
    })
}

/// The address of the memory a handle stands for, rejecting both a handle whose borrow has ended
/// and one that points at nothing, so that neither is turned into an address to read or write.
pub(crate) fn handle_memory_ptr(handle: &Handle, label: &str) -> napi::Result<*mut c_void> {
    native_result(label, handle.retain_lease())?;
    if handle.class() == crate::handle::HandleClass::Function {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label}: a native function is not data memory"),
        ));
    }
    if handle.is_invalidated() {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!(
                "{label}: the handle refers to nothing, {}",
                handle.ended_reason()
            ),
        ));
    }

    let ptr = handle.as_ptr();

    if ptr.is_null() {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label}: {NULL_HANDLE}"),
        ));
    }

    Ok(ptr)
}

/// The bytes a field of `codec` occupies, rejecting a field stored inline whose size its descriptor
/// does not declare, since nothing then bounds the memory the field spans.
pub(crate) fn field_size(codec: &crate::ffi::codec::Codec, label: &str) -> napi::Result<usize> {
    codec.field_size().ok_or_else(|| {
        napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label}: the descriptor of a field stored inline must declare its size"),
        )
    })
}

pub(crate) fn handle_memory_range(
    handle: &Handle,
    offset: usize,
    size: usize,
    label: &str,
) -> napi::Result<*mut c_void> {
    handle
        .check_range(offset, size)
        .map_err(|error| napi::Error::new(napi::Status::InvalidArg, format!("{label}: {error}")))?;

    Ok(handle_memory_ptr(handle, label)?.wrapping_byte_add(offset))
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub(crate) fn byte_count_from_f64(value: f64, label: &str) -> napi::Result<usize> {
    const MAX_EXACT_INTEGER: f64 = 9_007_199_254_740_992.0;

    if value.fract() != 0.0 || !(0.0..=MAX_EXACT_INTEGER).contains(&value) {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} must be a whole byte count in 0..=2^53, got {value}"),
        ));
    }

    Ok(value as usize)
}

pub(crate) fn type_from_bigint(
    value: &napi::bindgen_prelude::BigInt,
    label: &str,
) -> napi::Result<glib::Type> {
    let (_, type_value, lossless) = value.get_u64();

    type_from_u64(type_value, lossless, label)
}

/// Reads a `GType` JavaScript passes as a bigint.
pub(crate) fn type_from_js(
    value: napi::bindgen_prelude::Unknown<'_>,
    label: &str,
) -> napi::Result<glib::Type> {
    let (type_value, lossless) = bigint_u64(value)?;

    type_from_u64(type_value, lossless, label)
}

/// The low 64 bits of a bigint and whether they hold all of it, read without the word buffer
/// napi's `BigInt` allocates.
pub(crate) fn bigint_u64(value: napi::bindgen_prelude::Unknown<'_>) -> napi::Result<(u64, bool)> {
    use napi::bindgen_prelude::JsValue as _;

    let mut word = 0;
    let mut lossless = false;
    // SAFETY: the env and value come from a live `Unknown`, and both out-pointers are locals.
    napi::check_status!(unsafe {
        napi::sys::napi_get_value_bigint_uint64(
            value.value().env,
            value.raw(),
            &raw mut word,
            &raw mut lossless,
        )
    })?;

    Ok((word, lossless))
}

pub(crate) fn type_from_u64(
    type_value: u64,
    lossless: bool,
    label: &str,
) -> napi::Result<glib::Type> {
    use glib::translate::FromGlib as _;

    if !lossless {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} type exceeds the 64-bit type range"),
        ));
    }
    let Ok(gtype) = glib::ffi::GType::try_from(type_value) else {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} type exceeds the platform type range"),
        ));
    };
    let type_ = unsafe { glib::Type::from_glib(gtype) };
    if !type_.is_valid() {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} type must be non-zero"),
        ));
    }
    if !names_registered_type(gtype) {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("{label} type {type_value} is not a registered type"),
        ));
    }
    Ok(type_)
}

const FUNDAMENTAL_SHIFT: glib::ffi::GType = 2;
const FUNDAMENTAL_MAX: glib::ffi::GType = 255 << FUNDAMENTAL_SHIFT;
const TYPE_ID_MASK: glib::ffi::GType = (1 << FUNDAMENTAL_SHIFT) - 1;

/// The types `GLib` lists below its fundamentals, as of the type registration serial they were
/// gathered at.
#[derive(Default)]
struct DerivedTypes {
    serial: Option<u32>,
    types: HashSet<glib::ffi::GType>,
}

thread_local! {
    static DERIVED_TYPES: RefCell<DerivedTypes> = RefCell::default();
}

impl DerivedTypes {
    fn contains(&mut self, node: glib::ffi::GType) -> bool {
        if self.types.contains(&node) {
            return true;
        }
        let serial = unsafe { glib::gobject_ffi::g_type_get_type_registration_serial() };
        if self.serial == Some(serial) {
            return false;
        }
        self.serial = Some(serial);
        self.gather();
        self.types.contains(&node)
    }

    fn gather(&mut self) {
        use glib::translate::{FromGlib as _, IntoGlib as _};

        let mut pending: Vec<glib::Type> = (1..=FUNDAMENTAL_MAX >> FUNDAMENTAL_SHIFT)
            .map(|id| unsafe { glib::Type::from_glib(id << FUNDAMENTAL_SHIFT) })
            .collect();
        while let Some(type_) = pending.pop() {
            for child in &type_.children() {
                self.types.insert(child.into_glib());
                pending.push(*child);
            }
        }
    }
}

/// Whether `gtype` is the id of a type `GLib` has registered, ignoring the two low bits `GLib`
/// itself ignores. `GLib` reads a value in the fundamental range from a static table, so asking for
/// its name is safe and answers null for a slot nothing claimed. Above that range a `GType` is the
/// address of a type node, which `GLib` reads without checking, so such a value is only compared
/// with the types `GLib` lists below its fundamentals. `GLib` never frees a type node, so that set
/// only grows: it is gathered again when a value is missing from it and a type has been registered
/// since.
pub(crate) fn names_registered_type(gtype: glib::ffi::GType) -> bool {
    if gtype <= FUNDAMENTAL_MAX {
        return !unsafe { glib::gobject_ffi::g_type_name(gtype) }.is_null();
    }
    DERIVED_TYPES.with_borrow_mut(|derived| derived.contains(gtype & !TYPE_ID_MASK))
}
