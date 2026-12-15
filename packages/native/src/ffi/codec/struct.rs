use anyhow::bail;

use super::Codec;
use super::prelude::*;
use crate::ffi::lifecycle::{FunctionResolver, RecordConverter};
use crate::handle::{Access, BoxedFreeFn, DeclaredType, Handle, HandleClass, TypeName};

const LENT_ONLY: &str = "a plain struct declares no free function and cannot be copied byte for byte, so nothing names the function that would release it: it can only be lent (transfer none), never handed over";

const CALL_LENT_ONLY: &str = "a plain struct lent for the duration of a call is read in place, so it cannot also be handed over";

const CALLER_ALLOCATED_LENT_ONLY: &str = "a caller-allocated plain struct is filled into storage this side already owns, so it cannot also be handed over";

const SLOT_LENT_ONLY: &str = "a plain struct written into a pointer slot is stored in place, and nothing would release what the slot held, so it cannot be handed over";

const LENT_SLOT_KEEPS_ITS_STRUCT: &str = "a plain struct lent to a callback through an inout pointer stays with the caller that lent it, so the callback can write back only that struct or null";

/// The record every typed instance begins with, which an object or fundamental instance passes for.
const TYPE_INSTANCE: &str = "GTypeInstance";

/// A struct's declared copy function, which duplicates an instance. A refcounted record spells the
/// same slot as its ref function, which returns the very pointer it was handed.
type StructCopyFn = unsafe extern "C" fn(*const c_void) -> *mut c_void;

#[derive(Debug, Clone)]
pub struct StructCodec {
    pub ownership: Ownership,
    /// The name the library gives the record. A handle decoded through the codec carries it, and a
    /// handle that declares another type does not encode. A struct without one takes any handle.
    pub type_name: Option<TypeName>,
    pub size: Option<usize>,
    pub caller_allocated: bool,
    pub inline: bool,
    pub copy_resolver: Option<FunctionResolver>,
    pub free_resolver: Option<FunctionResolver>,
    pub copy_converter: Option<RecordConverter>,
    pub value_safe: bool,
    /// The access a view of the record gets, which is also the access the parameter accepts.
    pub view_access: Access,
    pub abi_fields: Option<Vec<Codec>>,
}

impl Encoder for StructCodec {
    fn check_instance(&self, handle: &Handle) -> anyhow::Result<()> {
        let Some(expected) = &self.type_name else {
            return Ok(());
        };
        let accepted = match (handle.declared_type(), handle.class()) {
            (Some(DeclaredType::Record(actual)), _) => actual == expected,
            (Some(DeclaredType::Pointer(_) | DeclaredType::Boxed(_)), _) => false,
            (None, HandleClass::Boxed) => handle.boxed_type().is_none(),
            (None, HandleClass::Object | HandleClass::Fundamental) => {
                expected.as_str() == TYPE_INSTANCE
            }
            (None, _) => true,
        };
        anyhow::ensure!(
            accepted,
            ArgumentTypeError(format!(
                "Expected a {expected} record, got {}",
                handle.type_description()
            ))
        );

        Ok(())
    }

    fn check_argument(&self, handle: &Handle) -> anyhow::Result<()> {
        if self.view_access == Access::Const {
            return Ok(());
        }

        handle.check_mutable()
    }

    fn value_layout(&self) -> Option<(&[Codec], usize)> {
        self.abi_fields.as_deref().zip(self.size)
    }

    fn owned_release(&self) -> anyhow::Result<Option<ffi::ReleaseKind>> {
        if self.ownership.is_borrowed() {
            return Ok(None);
        }
        self.ensure_transfer(self.ownership)?;
        Ok(Some(self.free_fn()?.map_or(
            ffi::ReleaseKind::GFree,
            ffi::ReleaseKind::Function,
        )))
    }

    fn object_ptr_context(&self) -> &'static str {
        "Struct object"
    }

    unsafe fn ref_for_transfer(&self, ptr: *mut c_void) -> anyhow::Result<*mut c_void> {
        ref_for_full_transfer(self.ownership, ptr, |ptr| self.duplicate(ptr))
    }
}

impl StructCodec {
    /// The type a handle the codec decodes declares.
    pub(crate) fn declared_type(&self) -> Option<DeclaredType> {
        self.type_name.clone().map(DeclaredType::Record)
    }

    /// Records on a handle the codec decoded the record's layout and name.
    fn declared(&self, handle: Handle) -> Handle {
        handle
            .with_declared_layout(self.size, self.value_safe)
            .with_declared_type(self.declared_type())
    }

    /// The declared copy and free functions, resolved together: a copy is only usable when
    /// something also names how to release what it returns.
    fn lifecycle_fns(&self) -> anyhow::Result<Option<(StructCopyFn, BoxedFreeFn)>> {
        let (Some(copy), Some(free)) = (self.copy_resolver.as_ref(), self.free_resolver.as_ref())
        else {
            return Ok(None);
        };

        Ok(Some(unsafe {
            (copy.get::<StructCopyFn>()?, free.get::<BoxedFreeFn>()?)
        }))
    }

    pub(crate) fn free_fn(&self) -> anyhow::Result<Option<BoxedFreeFn>> {
        self.free_resolver
            .as_ref()
            .map(|resolver| unsafe { resolver.get::<BoxedFreeFn>() })
            .transpose()
    }

    /// Paths that store or read a pointer in place never release what was there before, so they
    /// take a struct only on loan however well its own lifecycle is described.
    fn ensure_lent(transfer: Ownership, context: &str) -> anyhow::Result<()> {
        anyhow::ensure!(transfer.is_borrowed(), "{context}");

        Ok(())
    }

    /// A full transfer is only accepted when the struct can be released: either it names its own
    /// free function, or it is a pointer-free block of known size this side can own outright.
    fn ensure_transfer(&self, transfer: Ownership) -> anyhow::Result<()> {
        anyhow::ensure!(
            transfer.is_borrowed() || self.free_resolver.is_some() || self.copy_size().is_some(),
            "{LENT_ONLY}"
        );

        Ok(())
    }

    /// The bytes a copy duplicates. Only a record whose layout holds no pointers is copied byte for
    /// byte, since a copy of a pointer would alias what the original owns.
    fn copy_size(&self) -> Option<usize> {
        self.size.filter(|_| self.value_safe)
    }

    /// Whether [`Self::duplicate`] can hand back a copy: a converted record, one that declares its
    /// copy and free functions, or one whose layout makes a byte copy sound.
    pub(crate) fn is_duplicable(&self) -> bool {
        self.copy_converter.is_some()
            || (self.copy_resolver.is_some() && self.free_resolver.is_some())
            || self.copy_size().is_some()
    }

    /// Hands back a pointer this side no longer owns: the declared copy function when there is
    /// one, a byte copy when the size makes that sound, and an error when neither is available.
    fn duplicate(&self, ptr: *mut c_void) -> anyhow::Result<*mut c_void> {
        if let Some(converter) = &self.copy_converter {
            let free = self.free_fn()?.ok_or_else(|| {
                anyhow::anyhow!("A foreign record conversion requires a free function")
            })?;
            return converter.copy(ptr, free);
        }
        if let Some((copy_fn, _)) = self.lifecycle_fns()? {
            return Ok(unsafe { copy_fn(ptr.cast_const()) });
        }

        match self.copy_size() {
            Some(size) => Ok(unsafe { glib::ffi::g_memdup2(ptr.cast_const(), size) }),
            None => bail!("{LENT_ONLY}"),
        }
    }

    /// The function that releases what [`Self::duplicate`] hands back: the declared free function
    /// for a converted or declared copy, `g_free` for a byte copy, and an error where no copy can
    /// be made.
    pub(crate) fn copy_free_fn(&self) -> anyhow::Result<BoxedFreeFn> {
        if self.copy_converter.is_some() {
            return self.free_fn()?.ok_or_else(|| {
                anyhow::anyhow!("A foreign record conversion requires a free function")
            });
        }
        if let Some((_, free_fn)) = self.lifecycle_fns()? {
            return Ok(free_fn);
        }

        match self.copy_size() {
            Some(_) => Ok(glib::ffi::g_free),
            None => bail!("{LENT_ONLY}"),
        }
    }

    /// Wraps a pointer the callee handed over, owning it through the declared free function when
    /// there is one and through `g_free` when only the size vouches for the allocation.
    fn take_ownership(&self, ptr: *mut c_void) -> anyhow::Result<Handle> {
        Ok(Handle::owned_struct_with_free_fn(ptr, self.free_fn()?))
    }

    /// Wraps a pointer the callee keeps owning: copied through the declared copy function, else
    /// through a byte copy when the layout makes one sound, else borrowed for the call's duration.
    fn borrow_or_copy(&self, ptr: *mut c_void) -> anyhow::Result<Handle> {
        if self.copy_converter.is_some() {
            return self.take_ownership(self.duplicate(ptr)?);
        }
        if let Some((copy_fn, free_fn)) = self.lifecycle_fns()? {
            return Ok(Handle::owned_struct_with_free_fn(
                unsafe { copy_fn(ptr.cast_const()) },
                Some(free_fn),
            ));
        }

        Ok(self.copy_size().map_or_else(
            || Handle::from_glib_borrow(ptr).with_access(self.view_access),
            |size| Handle::owned_struct(unsafe { glib::ffi::g_memdup2(ptr.cast_const(), size) }),
        ))
    }

    fn acquire(&self, ptr: *mut c_void, transfer: Ownership) -> anyhow::Result<Handle> {
        self.ensure_transfer(transfer)?;

        let handle = if transfer.is_full() {
            self.take_ownership(ptr)?
        } else {
            self.borrow_or_copy(ptr)?
        };

        Ok(self.declared(handle))
    }

    fn write_inline(
        &self,
        slot: ffi::Slot,
        value: Unknown<'_>,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        let Some(size) = self.size else {
            bail!("Cannot write an inline struct field whose size is unknown")
        };
        let src_ptr = self.checked_handle_ptr(value, "Struct field write", |handle| {
            handle.check_range(0, size)
        })?;
        if src_ptr.is_null() {
            bail!(ArgumentTypeError(
                "Cannot write null into an inline struct field".to_owned()
            ))
        }
        if is_slot_its_own_source(slot, src_ptr) {
            return Ok(None);
        }
        copy_into_slot(slot, src_ptr, size);
        Ok(None)
    }

    /// Writes back what a callback left in the inout slot that lent it a struct. The struct stays
    /// with its lender, so writing back the same struct leaves the slot as it is and null clears
    /// it; any other struct would hand the lender memory it does not own.
    pub fn write_lent_back(slot: ffi::Slot, value: Unknown<'_>) -> anyhow::Result<()> {
        let ptr = value::handle_ptr(value, "Struct write-back")?;
        if ptr.is_null() {
            // SAFETY: the slot is the inout pointer the C caller lends for the length of the call.
            unsafe { slot.store(ptr) };
            return Ok(());
        }
        // SAFETY: as above.
        let lent = unsafe { slot.load() };
        anyhow::ensure!(std::ptr::eq(ptr, lent), "{LENT_SLOT_KEEPS_ITS_STRUCT}");

        Ok(())
    }

    fn write_pointer_slot(
        &self,
        slot: ffi::Slot,
        value: Unknown<'_>,
        init: SlotInit,
        size: usize,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        let src_ptr = self.checked_handle_ptr(value, "Struct field write", |handle| {
            handle.check_range(0, size)
        })?;
        if src_ptr.is_null() {
            unsafe { slot.store(std::ptr::null_mut()) };
            return Ok(None);
        }
        if !init.is_initialized() {
            unsafe { slot.store(src_ptr) };
            return Ok(None);
        }
        let dest_ptr = unsafe { slot.load() };
        if dest_ptr.is_null() {
            bail!("Struct field write into null pointer slot")
        }
        unsafe {
            std::ptr::copy(src_ptr.cast::<u8>(), dest_ptr.cast::<u8>(), size);
        }
        Ok(None)
    }
}

impl Decoder for StructCodec {
    fn is_inline(&self) -> bool {
        self.inline
    }

    fn decode_call<'e>(&self, env: &'e Env, stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        self.decode_call_non_null(env, stash, "Struct", |struct_ptr| {
            Ok(value::handle_to_unknown(
                env,
                self.acquire(struct_ptr, self.ownership)?,
            )?)
        })
    }

    read_value_non_null!(|self, env, ptr, transfer| {
        let handle = if self.caller_allocated {
            Self::ensure_lent(transfer, CALLER_ALLOCATED_LENT_ONLY)?;

            self.declared(Handle::from_glib_borrow(ptr))
                .with_access(Access::Writable)
        } else {
            self.acquire(ptr, transfer)?
        };

        Ok(value::handle_to_unknown(env, handle)?)
    });

    unsafe fn read_lent_value<'e>(
        &self,
        env: &'e Env,
        ptr: *mut c_void,
        _context: &str,
        transfer: Ownership,
    ) -> anyhow::Result<Unknown<'e>> {
        Self::ensure_lent(transfer, CALL_LENT_ONLY)?;

        self.decode_non_null(env, ptr, |ptr| {
            Ok(value::handle_to_unknown(
                env,
                self.declared(Handle::from_glib_borrow(ptr)).with_access(
                    if self.caller_allocated {
                        Access::Writable
                    } else {
                        self.view_access
                    },
                ),
            )?)
        })
    }
}

impl PtrWriter for StructCodec {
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

        Self::ensure_lent(self.ownership, SLOT_LENT_ONLY)?;

        match self.copy_size() {
            Some(size) => self.write_pointer_slot(slot, value, init, size),
            None => write_object_ptr(slot, value, "Struct field write", |handle| {
                Encoder::check_instance(self, handle)
            }),
        }
    }
}
