use std::ffi::c_void;

use napi::Env;
use napi::bindgen_prelude::*;

use crate::api::{field_size, handle_memory_range, native_result};
use crate::ffi::codec::{Codec, Decoder as _, ReadCtx};
use crate::handle::Handle;
use crate::host::callback_error::CallbackErrorScope;
use crate::value;

fn decode_field<'e>(
    env: &'e Env,
    field_ptr: *const c_void,
    field_codec: &Codec,
) -> anyhow::Result<Unknown<'e>> {
    unsafe { field_codec.read(env, ReadCtx::slot(field_ptr, "field read")) }
}

pub(crate) fn read_field_at<'e>(
    env: &'e Env,
    handle: &Handle,
    field_codec: &Codec,
    offset: usize,
) -> Result<Unknown<'e>> {
    let _errors = CallbackErrorScope::open(*env);
    let _leases = crate::handle::LeaseScope::open();
    let size = field_size(field_codec, "field read")?;
    let field_ptr = handle_memory_range(handle, offset, size, "field read")?;

    if field_codec.is_inline() {
        let declared_type = native_result("field read", field_codec.declared_type())?;
        return value::handle_to_unknown(
            env,
            Handle::field(handle, offset, size, field_codec.is_value_safe())
                .with_declared_type(declared_type),
        );
    }

    if let Codec::Callback(callback) = field_codec {
        let ptr = unsafe { field_ptr.cast::<*mut c_void>().read_unaligned() };
        return native_result(
            "field read",
            callback.decode_pointer(env, ptr, Some(handle.clone())),
        );
    }

    native_result(
        "field read",
        decode_field(env, field_ptr.cast_const(), field_codec).and_then(|field| {
            if field_codec.is_handle_backed() && field.get_type()? == ValueType::External {
                let decoded = value::read_handle(field)?;
                if field_codec.may_borrow_pointers() || decoded.is_borrowed() {
                    decoded.keep_alive(handle);
                }
            }
            Ok(field)
        }),
    )
}
