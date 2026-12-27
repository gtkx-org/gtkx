use std::ops::Deref;

use libffi::middle as libffi;
use napi_derive::napi;

use super::prelude::*;
use crate::api::bind::{FunctionPlan, FunctionSignature};
use crate::ffi::closure::ClosureState;
use crate::ffi::codec::Codec;
use crate::ffi::lifecycle::FunctionResolver;
use crate::value::{ClosureHandle, External};

/// Lifetime of a marshalled callback closure: `call` lasts only for the duration of the call,
/// `notified` is freed by a destroy notify, `async` spans a single async use, `forever` is never freed.
#[napi(string_enum = "lowercase")]
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum CallbackScope {
    #[default]
    Call,
    Notified,
    Async,
    Forever,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CallbackReleasePolicy {
    Scope,
    AsyncCompletion,
}

/// Signature of the destroy the callee is passed: `destroyNotify` is a `GDestroyNotify`, taking the
/// user data alone, and `closureNotify` is a `GClosureNotify`, taking the user data and the
/// `GClosure` being finalized.
#[napi(string_enum = "camelCase")]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum DestroyNotifyKind {
    #[default]
    DestroyNotify,
    ClosureNotify,
}

#[derive(Debug, Clone)]
pub struct CallbackCodec {
    pub signature: FunctionSignature,
    pub has_destroy: bool,
    pub destroy_kind: DestroyNotifyKind,
    pub has_user_data: bool,
    pub scope: CallbackScope,
    pub(crate) release_policy: CallbackReleasePolicy,
    /// The C function a skipped call runs in its place.
    pub(crate) fallback_resolver: Option<FunctionResolver>,
}

impl Deref for CallbackCodec {
    type Target = FunctionPlan;

    fn deref(&self) -> &Self::Target {
        &self.signature
    }
}

impl DestroyNotifyKind {
    fn entry_point(self) -> *mut c_void {
        match self {
            Self::DestroyNotify => ClosureState::destroy as *mut c_void,
            Self::ClosureNotify => ClosureState::destroy_as_closure_notify as *mut c_void,
        }
    }
}

pub(crate) fn validate_callback_outputs(
    arg_codecs: &[Codec],
    return_codec: &Codec,
) -> anyhow::Result<()> {
    return_codec.validate_outbound_hash_tables()?;
    for codec in arg_codecs {
        if let Codec::Ref(reference) = codec {
            reference.inner_codec().validate_outbound_hash_tables()?;
        }
    }
    Ok(())
}

impl Encoder for CallbackCodec {
    fn append_ffi_arg_types(&self, types: &mut Vec<libffi::Type>) {
        types.push(libffi::Type::pointer());
        if self.has_user_data {
            types.push(libffi::Type::pointer());
        }
        if self.has_destroy {
            types.push(libffi::Type::pointer());
        }
    }

    fn encode(&self, env: &Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        self.encode_with_reference(env, value, false)
    }
}

impl CallbackCodec {
    pub(crate) fn encode_weak(&self, env: Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        self.encode_with_reference(&env, value, true)
    }

    fn encode_with_reference(
        &self,
        env: &Env,
        value: Unknown<'_>,
        weak: bool,
    ) -> anyhow::Result<ffi::Stash> {
        let js_fn = match value.get_type()? {
            ValueType::Function => {
                self.signature.ensure_callback()?;
                validate_callback_outputs(&self.arg_codecs, &self.return_codec)?;
                if weak {
                    ClosureHandle::weak_from_js_value(env, &value)?
                } else {
                    ClosureHandle::from_js_value(env, &value)?
                }
            }
            ValueType::Null | ValueType::Undefined => {
                return Ok(self.null_callback_value());
            }
            _ => bail_expected!("a Callback", "callback"),
        };

        let is_oneshot = self.scope == CallbackScope::Async;

        let state = ClosureState::boxed(js_fn, self.signature.clone(), is_oneshot);
        if let Some(resolver) = &self.fallback_resolver {
            // SAFETY: the function is only ever called through this callback's CIF, the signature
            // codegen checks a fallback function has.
            let function = unsafe { resolver.get::<unsafe extern "C" fn()>() }?;
            state
                .data_ref()
                .set_fallback_function(function as *mut c_void);
        }
        let fn_ptr = state.code_ptr;

        let destroy = self.has_destroy.then(|| {
            if self.scope == CallbackScope::Notified {
                self.destroy_kind.entry_point()
            } else {
                std::ptr::null_mut()
            }
        });

        let has_user_data = self.has_user_data;

        if self.scope == CallbackScope::Call {
            let state_ptr = (&raw const *state).cast::<c_void>().cast_mut();

            return Ok(ffi::Stash::Callback(ffi::CallbackValue::new(
                fn_ptr,
                state_ptr,
                has_user_data,
                destroy,
                Some(state),
            )));
        }

        let is_immortal = self.release_policy != CallbackReleasePolicy::AsyncCompletion
            && (self.scope == CallbackScope::Forever
                || (self.scope == CallbackScope::Notified && !has_user_data));
        let value = ffi::CallbackValue::new_pending_transfer(fn_ptr, has_user_data, destroy, state);

        if is_immortal {
            value.retain_forever();
        }

        Ok(ffi::Stash::Callback(value))
    }
}

impl Decoder for CallbackCodec {
    fn decode_call<'e>(&self, env: &'e Env, stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        unsafe {
            self.read_value(
                env,
                stash.as_ptr("callback pointer")?,
                "callback pointer",
                Ownership::Borrowed,
            )
        }
    }

    unsafe fn read_value<'e>(
        &self,
        env: &'e Env,
        ptr: *mut c_void,
        _context: &str,
        _transfer: Ownership,
    ) -> anyhow::Result<Unknown<'e>> {
        self.decode_pointer(env, ptr, None)
    }
}

impl CallbackCodec {
    pub(crate) fn decode_pointer<'e>(
        &self,
        env: &'e Env,
        ptr: *mut c_void,
        owner: Option<crate::handle::Handle>,
    ) -> anyhow::Result<Unknown<'e>> {
        if ptr.is_null() {
            return Ok(value::js_null(env)?);
        }
        anyhow::ensure!(
            !self.has_user_data && !self.has_destroy,
            "A bare callback pointer cannot have closure data"
        );
        Ok(ffi::closure::DecodedCallback {
            function: External::new(crate::handle::Handle::function(ptr, owner, false, false)),
            user_data: Either::B(Null),
        }
        .into_unknown(env)?)
    }
}

impl PtrWriter for CallbackCodec {}

impl CallbackCodec {
    #[must_use]
    pub(crate) fn can_release_with_async_completion(&self) -> bool {
        self.release_policy == CallbackReleasePolicy::AsyncCompletion
    }

    fn null_callback_value(&self) -> ffi::Stash {
        ffi::Stash::Callback(ffi::CallbackValue::new(
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            self.has_user_data,
            if self.has_destroy {
                Some(std::ptr::null_mut())
            } else {
                None
            },
            None,
        ))
    }
}
