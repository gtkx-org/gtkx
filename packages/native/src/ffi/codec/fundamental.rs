use anyhow::bail;

use super::prelude::*;
use crate::api::vtable::query_type;
use crate::ffi::lifecycle::{FunctionResolver, TypeResolver};
use crate::handle::{Fundamental, Handle, HandleClass, RefFn, UnrefFn};

#[derive(Debug, Clone)]
pub struct FundamentalCodec {
    pub ownership: Ownership,
    pub ref_resolver: Option<FunctionResolver>,
    pub unref_resolver: Option<FunctionResolver>,
    pub unref_label: String,
    pub caller_allocated: bool,
    pub inline: bool,
    pub value_safe: bool,
    pub type_resolver: Option<TypeResolver>,
}

impl FundamentalCodec {
    pub fn lookup_fns(&self) -> anyhow::Result<(Option<RefFn>, Option<UnrefFn>)> {
        let ref_fn = self
            .ref_resolver
            .as_ref()
            .map(|resolver| unsafe { resolver.get::<RefFn>() })
            .transpose()?;
        let unref_fn = self
            .unref_resolver
            .as_ref()
            .map(|resolver| unsafe { resolver.get::<UnrefFn>() })
            .transpose()?;
        anyhow::ensure!(
            ref_fn.is_some() || unref_fn.is_none(),
            "Fundamental type declares unref '{}' without a ref function; a wrapper built from it would release a reference it never took",
            self.unref_label
        );
        Ok((ref_fn, unref_fn))
    }

    /// The instance size of the declared type, which bounds every instance of it or of a subtype.
    /// A fundamental whose type is not instantiatable, such as `GVariant`, has none.
    fn instance_size(&self) -> anyhow::Result<Option<usize>> {
        let type_ = self
            .type_resolver
            .as_ref()
            .map(TypeResolver::get)
            .transpose()?
            .flatten();
        Ok(type_
            .and_then(query_type)
            .map(|query| query.instance_size as usize)
            .filter(|&size| size > 0))
    }

    fn wrap(&self, ptr: *mut c_void, transfer: Ownership) -> anyhow::Result<Handle> {
        let (ref_fn, unref_fn) = self.lookup_fns()?;
        let fundamental = if transfer.is_full() {
            unsafe { Fundamental::from_glib_full(ptr, unref_fn) }
        } else {
            unsafe { Fundamental::from_glib_none(ptr, ref_fn, unref_fn) }
        };
        Ok(Handle::from(fundamental).with_declared_layout(self.instance_size()?, self.value_safe))
    }
}

impl Encoder for FundamentalCodec {
    fn object_ptr_context(&self) -> &'static str {
        "Fundamental"
    }

    /// The release function the codec is about to call is the exact primitive here: a fundamental
    /// need not be a `GTypeInstance` at all, so reading a `GType` out of an arbitrary fundamental
    /// pointer would itself be the unsafe act the check exists to prevent.
    fn check_instance(&self, handle: &Handle) -> anyhow::Result<()> {
        anyhow::ensure!(
            matches!(
                handle.class(),
                HandleClass::Fundamental | HandleClass::Opaque
            ),
            "Expected an instance of the fundamental type released by {}, got a {:?} handle",
            self.unref_label,
            handle.class()
        );

        let (Some(expected), Some(actual)) = (self.lookup_fns()?.1, handle.fundamental_unref_fn())
        else {
            return Ok(());
        };
        anyhow::ensure!(
            std::ptr::fn_addr_eq(expected, actual),
            "Expected an instance of the fundamental type released by {}, got one released by a different function",
            self.unref_label
        );

        Ok(())
    }

    fn owned_release(&self) -> anyhow::Result<Option<ffi::ReleaseKind>> {
        if self.ownership.is_borrowed() {
            return Ok(None);
        }
        Ok(self.lookup_fns()?.1.map(ffi::ReleaseKind::Function))
    }

    fn transfer_release(&self) -> anyhow::Result<Option<ffi::ReleaseKind>> {
        if self.ownership.is_borrowed() || self.lookup_fns()?.0.is_none() {
            return Ok(None);
        }
        self.owned_release()
    }

    unsafe fn ref_for_transfer(&self, ptr: *mut c_void) -> anyhow::Result<*mut c_void> {
        ref_for_full_transfer(self.ownership, ptr, |ptr| {
            let (ref_fn, _) = self.lookup_fns()?;
            match ref_fn {
                Some(ref_fn) => Ok(unsafe { ref_fn(ptr) }),
                None => Ok(ptr),
            }
        })
    }
}

impl Decoder for FundamentalCodec {
    fn is_inline(&self) -> bool {
        self.inline
    }

    fn decode_call<'e>(&self, env: &'e Env, stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        self.decode_call_non_null(env, stash, "Fundamental", |ptr| {
            Ok(value::handle_to_unknown(
                env,
                self.wrap(ptr, self.ownership)?,
            )?)
        })
    }

    read_value_non_null!(|self, env, ptr, transfer| {
        if self.caller_allocated {
            return Ok(value::handle_to_unknown(
                env,
                Handle::from_glib_borrow(ptr)
                    .with_declared_layout(self.instance_size()?, self.value_safe),
            )?);
        }

        Ok(value::handle_to_unknown(env, self.wrap(ptr, transfer)?)?)
    });
}

impl PtrWriter for FundamentalCodec {
    write_return_transferred!("Fundamental return: cannot transfer ownership");

    fn write_value_to_ptr(
        &self,
        _env: &Env,
        slot: ffi::Slot,
        value: Unknown<'_>,
        init: SlotInit,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        let (ref_fn, unref_fn) = self.lookup_fns()?;
        if self.inline {
            bail!("Cannot write the inline fundamental field: its size is unknown")
        }
        if self.ownership.is_borrowed() {
            return store_acquired_slot(
                slot,
                value,
                "Fundamental field write",
                |handle| Encoder::check_instance(self, handle),
                |new_ptr| unsafe { ref_fn.map_or(new_ptr, |f| f(new_ptr)) },
                ref_fn.and(unref_fn).map(ffi::ReleaseKind::Function),
            );
        }
        swap_owned_slot(
            slot,
            value,
            init,
            "Fundamental field write",
            |handle| Encoder::check_instance(self, handle),
            |new_ptr| unsafe { ref_fn.map_or(new_ptr, |f| f(new_ptr)) },
            |old_ptr| unsafe {
                if let Some(unref_fn) = unref_fn {
                    unref_fn(old_ptr);
                }
            },
        )
    }
}
