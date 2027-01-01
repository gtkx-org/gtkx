use std::ffi::c_int;

use anyhow::bail;
use glib::prelude::StaticType as _;
use glib::translate::IntoGlib as _;
use glib::{self};

use super::Codec;
use super::prelude::*;
use crate::ffi::lifecycle::{FunctionResolver, TypeResolver};
use crate::handle::{Access, Boxed, BoxedFreeFn, DeclaredType, Handle, HandleClass};

const POINTER_TYPE: &str = "it is registered as a plain pointer type rather than a boxed one, so \
                            no functions are known that would copy or free it";

fn is_boxed_type(type_: glib::Type) -> bool {
    type_.is_a(glib::Type::BOXED)
}

/// Whether a closure is floating. `GLib` has no accessor for the flag, so it is read from the word
/// of bit fields a `GClosure` starts with, which `GLib` changes only atomically and in which GCC
/// and Clang place the flag at bit 28 on the little-endian targets GTKX builds for.
unsafe fn is_floating_closure(closure: *mut glib::gobject_ffi::GClosure) -> bool {
    const FLOATING: c_int = 1 << 28;
    // SAFETY: the caller passes a live closure, whose first field is an aligned `guint`.
    (unsafe { glib::ffi::g_atomic_int_get(closure.cast()) } & FLOATING) != 0
}

/// Takes a closure's floating reference as the real one a transfer transfers, as
/// `acquire_decoded_ref` does for an object: GIR cannot mark a return as floating, so a closure
/// returned in full may be floating, and a consumer that sinks it would then take the reference
/// the handle owns.
unsafe fn sink_transferred_closure(closure: *mut glib::gobject_ffi::GClosure) {
    // SAFETY: the caller passes a live closure it holds a reference to, which the sink can only
    // trade for the floating one once `g_closure_ref` has taken another.
    if unsafe { is_floating_closure(closure) } {
        unsafe {
            glib::gobject_ffi::g_closure_ref(closure);
            glib::gobject_ffi::g_closure_sink(closure);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BoxedTypeSource {
    RegisteredName,
    TypeGetter,
}

/// How a callback reads a value its caller lends it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lending {
    /// The callback borrows the caller's instance until it returns.
    Borrow,
    /// The callback borrows the caller's instance until it returns without taking a reference,
    /// although the type counts references, because the instance is writable only while a single
    /// reference to it exists, as a `GstMiniObject` is.
    BorrowUnique,
    /// The callback borrows the caller's instance as [`Lending::BorrowUnique`] does, but the
    /// library lends it as `const`, so the callback only reads it.
    BorrowUniqueReadonly,
    /// The callback receives a copy of its own, which outlives the call. Copying a
    /// reference-counted record takes another reference to the same instance, a `GError`, which
    /// callbacks read but never write through, is duplicated, as GJS does, and a
    /// `GdkEventSequence`, which GDK never frees, stays the same pointer.
    Copy,
}

/// What a call receives when it takes a record over.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Giving {
    /// A copy, or for a reference-counted record a reference, of its own, so the handle stays
    /// usable.
    Copy,
    /// The instance with the reference the handle owns, which ends the handle, because the callee
    /// needs the only reference to it.
    Instance,
}

#[derive(Debug, Clone)]
pub struct BoxedCodec {
    pub ownership: Ownership,
    /// The name of the boxed type. A codec that resolves no `GType` for it, as for a record a
    /// library registers none for, takes a plain record of that C type name.
    pub type_name: String,
    pub type_resolver: TypeResolver,
    pub type_source: BoxedTypeSource,
    pub free_resolver: Option<FunctionResolver>,
    pub caller_allocated: bool,
    pub size: Option<usize>,
    pub inline: bool,
    pub value_safe: bool,
    pub lending: Lending,
    pub giving: Giving,
    /// The access a view of the record gets, which is also the access the parameter accepts.
    pub view_access: Access,
    pub abi_fields: Option<Vec<Codec>>,
}

unsafe fn write_inline_value(
    slot: ffi::Slot,
    src_ptr: *mut c_void,
) -> anyhow::Result<Option<ffi::PendingTransfer>> {
    let dest = slot.as_ptr().cast::<glib::gobject_ffi::GValue>();
    let src = src_ptr.cast::<glib::gobject_ffi::GValue>();
    let src_type = unsafe { (*src).g_type };

    if src_type == glib::Type::INVALID.into_glib() {
        bail!("Cannot write an uninitialized GValue into the inline boxed field 'GValue'")
    }

    unsafe {
        if (*dest).g_type != glib::Type::INVALID.into_glib() {
            glib::gobject_ffi::g_value_unset(dest);
        }
        glib::gobject_ffi::g_value_init(dest, src_type);
        glib::gobject_ffi::g_value_copy(src, dest);
    }

    Ok(None)
}

impl BoxedCodec {
    pub fn type_(&self) -> anyhow::Result<Option<glib::Type>> {
        self.type_resolver.get()
    }

    /// The type a handle the codec decodes declares.
    pub(crate) fn declared_type(&self) -> anyhow::Result<Option<DeclaredType>> {
        Ok(self.type_()?.map(DeclaredType::Boxed))
    }

    /// Records on a handle the codec decoded the record's layout and `GType`.
    fn declared(&self, handle: Handle) -> anyhow::Result<Handle> {
        Ok(handle
            .with_declared_layout(self.size, self.value_safe)
            .with_declared_type(self.declared_type()?))
    }

    /// The access a callback gets to the instance it is lent: it writes storage the caller
    /// provides for it to fill, and an instance that is writable while it holds the only
    /// reference.
    fn lent_access(&self) -> Access {
        if self.caller_allocated || self.lending == Lending::BorrowUnique {
            Access::Writable
        } else {
            self.view_access
        }
    }

    fn free_fn(&self) -> anyhow::Result<Option<BoxedFreeFn>> {
        let Some(resolver) = &self.free_resolver else {
            return Ok(None);
        };
        unsafe { resolver.get::<BoxedFreeFn>() }
            .map(Some)
            .map_err(|e| anyhow::anyhow!("Cannot decode boxed '{}': {e}", self.type_name))
    }

    /// The boxed type a copy for the callee is made and freed through.
    fn copy_type(&self) -> anyhow::Result<glib::Type> {
        let Some(type_) = self.type_()? else {
            bail!(
                "Cannot transfer ownership of boxed '{}': its GType cannot be resolved, so no copy can be made for the callee",
                self.type_name
            );
        };
        anyhow::ensure!(
            is_boxed_type(type_),
            "Cannot transfer ownership of '{}': {POINTER_TYPE}",
            self.type_name
        );

        Ok(type_)
    }

    /// The function that releases what [`Encoder::ref_for_transfer`] returns, given the copy
    /// alone.
    pub(crate) fn copy_free_fn(&self) -> anyhow::Result<BoxedFreeFn> {
        Ok(Boxed::free_fn_for(self.copy_type()?))
    }

    fn with_free_fn(
        &self,
        ptr: *mut c_void,
        transfer: Ownership,
    ) -> anyhow::Result<Option<Handle>> {
        let Some(free_fn) = self.free_fn()? else {
            return Ok(None);
        };
        Ok(Some(if transfer.is_full() {
            Boxed::from_glib_full_with_free_fn(ptr, free_fn).into()
        } else {
            Handle::from_glib_borrow(ptr).with_access(self.view_access)
        }))
    }

    fn adopted(&self, ptr: *mut c_void) -> anyhow::Result<Handle> {
        let type_ = self.type_()?;

        if let Some(type_) = type_.filter(|type_| is_boxed_type(*type_)) {
            if type_ == glib::Closure::static_type() {
                // SAFETY: the transfer gives the handle a reference to the live closure `ptr`.
                unsafe { sink_transferred_closure(ptr.cast()) };
            }
            return Ok(Boxed::from_glib_full(type_, ptr).into());
        }
        if let Some(handle) = self.with_free_fn(ptr, Ownership::Full)? {
            return Ok(handle);
        }
        match type_ {
            Some(_) => bail!(
                "Cannot take ownership of '{}': {POINTER_TYPE}",
                self.type_name
            ),
            None => bail!(
                "Cannot take ownership of boxed type '{}': no type available, so no function \
                 is known that would free it",
                self.type_name
            ),
        }
    }

    fn adopted_or_struct(&self, ptr: *mut c_void) -> anyhow::Result<Handle> {
        if self.free_resolver.is_none() && self.type_()?.is_none() {
            return Ok(Handle::owned_struct(ptr));
        }

        self.adopted(ptr)
    }

    fn copied(&self, ptr: *mut c_void) -> anyhow::Result<Handle> {
        let type_ = self.type_()?;

        if let Some(type_) = type_.filter(|type_| is_boxed_type(*type_)) {
            return Ok(unsafe { Boxed::from_glib_none(type_, ptr) }.into());
        }
        if let Some(handle) = self.with_free_fn(ptr, Ownership::Borrowed)? {
            return Ok(handle);
        }
        match type_ {
            Some(_) => Ok(Handle::from_glib_borrow(ptr).with_access(self.view_access)),
            None => bail!(
                "Cannot copy boxed type '{}': no type available, so no function \
                 is known that would copy it",
                self.type_name
            ),
        }
    }

    /// Copies a record a call returns without ownership, sinking a closure as `glib::Closure`
    /// does: GIR records a floating return as transfer none, and the floating reference belongs to
    /// the caller that receives it.
    fn returned_copy(&self, ptr: *mut c_void) -> anyhow::Result<Handle> {
        let handle = self.copied(ptr)?;
        if self.type_()? == Some(glib::Closure::static_type()) {
            // SAFETY: the copy took a reference of its own through `g_boxed_copy`, so sinking can
            // only drop the floating one.
            unsafe { glib::gobject_ffi::g_closure_sink(ptr.cast()) };
        }

        Ok(handle)
    }

    fn write_inline(
        &self,
        slot: ffi::Slot,
        value: Unknown<'_>,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        let Some(size) = self.size else {
            bail!(
                "Cannot write the inline boxed field '{}': its size is unknown",
                self.type_name
            )
        };
        let src_ptr = value::handle_ptr_checked(value, "Boxed field write", |handle| {
            Encoder::check_instance(self, handle)?;
            handle.check_range(0, size)
        })?;
        if src_ptr.is_null() {
            bail!(ArgumentTypeError(format!(
                "Cannot write null into the inline boxed field '{}'",
                self.type_name
            )))
        }
        if is_slot_its_own_source(slot, src_ptr) {
            return Ok(None);
        }
        match self.type_name.as_str() {
            "GValue" => return unsafe { write_inline_value(slot, src_ptr) },
            "GClosure" => bail!(
                "Cannot write the inline boxed field 'GClosure': it has no copy-into-place operation, \
                 so the reference count of the closure already in the slot cannot be preserved"
            ),
            _ => {}
        }
        copy_into_slot(slot, src_ptr, size);
        Ok(None)
    }
}

impl Encoder for BoxedCodec {
    fn value_layout(&self) -> Option<(&[Codec], usize)> {
        self.abi_fields.as_deref().zip(self.size)
    }

    fn object_ptr_context(&self) -> &'static str {
        "Boxed object"
    }

    fn check_argument(&self, handle: &Handle) -> anyhow::Result<()> {
        if self.view_access == Access::Const {
            return Ok(());
        }

        handle.check_mutable()
    }

    fn check_instance(&self, handle: &Handle) -> anyhow::Result<()> {
        anyhow::ensure!(
            !matches!(
                handle.class(),
                HandleClass::Object | HandleClass::Fundamental
            ),
            ArgumentTypeError(format!(
                "Expected a boxed value of type {}, got {}",
                self.type_name,
                handle.type_description()
            ))
        );

        let expected = self.type_()?;
        let actual = match handle.declared_type() {
            Some(DeclaredType::Record(name))
                if expected.is_none() && name.as_str() == self.type_name =>
            {
                return Ok(());
            }
            Some(DeclaredType::Pointer(_) | DeclaredType::Record(_)) => {
                bail!(ArgumentTypeError(format!(
                    "Expected a boxed value of type {}, got {}",
                    self.type_name,
                    handle.type_description()
                )))
            }
            Some(DeclaredType::Boxed(declared)) => Some(*declared),
            None => handle.boxed_type(),
        };
        let (Some(expected), Some(actual)) = (expected, actual) else {
            return Ok(());
        };
        anyhow::ensure!(
            actual.is_a(expected),
            ArgumentTypeError(format!(
                "Expected a boxed value of type {expected}, got {actual}"
            ))
        );

        Ok(())
    }

    fn owned_release(&self) -> anyhow::Result<Option<ffi::ReleaseKind>> {
        if self.ownership.is_borrowed() {
            return Ok(None);
        }
        let type_ = self.type_()?;
        if let Some(type_) = type_.filter(|type_| is_boxed_type(*type_)) {
            return Ok(Some(ffi::ReleaseKind::BoxedFree(type_)));
        }
        if let Some(free_fn) = self.free_fn()? {
            return Ok(Some(ffi::ReleaseKind::Function(free_fn)));
        }
        match type_ {
            Some(_) => bail!(
                "Cannot take ownership of '{}': {POINTER_TYPE}",
                self.type_name
            ),
            None => Ok(Some(ffi::ReleaseKind::GFree)),
        }
    }

    unsafe fn transfer_argument(
        &self,
        value: Unknown<'_>,
        ptr: *mut c_void,
    ) -> anyhow::Result<*mut c_void> {
        if self.giving == Giving::Instance {
            value::read_handle(value)?.hand_over()?;
            return Ok(ptr);
        }
        // SAFETY: as for this function.
        unsafe { self.ref_for_transfer(ptr) }
    }

    unsafe fn ref_for_transfer(&self, ptr: *mut c_void) -> anyhow::Result<*mut c_void> {
        ref_for_full_transfer(self.ownership, ptr, |ptr| {
            Ok(unsafe { Boxed::boxed_copy(self.copy_type()?, ptr) })
        })
    }
}

impl Decoder for BoxedCodec {
    fn is_inline(&self) -> bool {
        self.inline
    }

    fn decode_call<'e>(&self, env: &'e Env, stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        self.decode_call_non_null(env, stash, "Boxed", |ptr| {
            let handle = match self.ownership {
                Ownership::Full => self.adopted_or_struct(ptr)?,
                Ownership::Borrowed => self.returned_copy(ptr)?,
            };

            Ok(value::handle_to_unknown(env, self.declared(handle)?)?)
        })
    }

    read_value_non_null!(|self, env, ptr, transfer| {
        let handle = if self.caller_allocated {
            Handle::from_glib_borrow(ptr).with_access(Access::Writable)
        } else if transfer.is_full() {
            self.adopted(ptr)?
        } else {
            self.copied(ptr)?
        };
        Ok(value::handle_to_unknown(env, self.declared(handle)?)?)
    });

    unsafe fn read_lent_value<'e>(
        &self,
        env: &'e Env,
        ptr: *mut c_void,
        context: &str,
        transfer: Ownership,
    ) -> anyhow::Result<Unknown<'e>> {
        if transfer.is_full() {
            return unsafe { self.read_value(env, ptr, context, transfer) };
        }

        if self.lending == Lending::Copy && !self.caller_allocated {
            return unsafe { self.read_value(env, ptr, context, transfer) };
        }

        self.decode_non_null(env, ptr, |ptr| {
            Ok(value::handle_to_unknown(
                env,
                self.declared(Handle::from_glib_borrow(ptr))?
                    .with_access(self.lent_access()),
            )?)
        })
    }
}

impl PtrWriter for BoxedCodec {
    write_return_transferred!();

    fn write_value_to_ptr(
        &self,
        _env: &Env,
        slot: ffi::Slot,
        value: Unknown<'_>,
        init: SlotInit,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        if self.inline {
            return self.write_inline(slot, value);
        }
        let Some(type_) = self.type_()?.filter(|type_| is_boxed_type(*type_)) else {
            return write_object_ptr(slot, value, "Boxed field write", |handle| {
                Encoder::check_instance(self, handle)
            });
        };
        if self.ownership.is_borrowed() {
            return store_acquired_slot(
                slot,
                value,
                "Boxed field write",
                |handle| Encoder::check_instance(self, handle),
                |new_ptr| unsafe { Boxed::boxed_copy(type_, new_ptr) },
                Some(ffi::ReleaseKind::BoxedFree(type_)),
            );
        }
        swap_owned_slot(
            slot,
            value,
            init,
            "Boxed field write",
            |handle| Encoder::check_instance(self, handle),
            |new_ptr| unsafe { Boxed::boxed_copy(type_, new_ptr) },
            |old_ptr| unsafe {
                glib::gobject_ffi::g_boxed_free(type_.into_glib(), old_ptr);
            },
        )
    }
}
