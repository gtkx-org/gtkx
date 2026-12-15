use super::prelude::*;
use crate::handle::{DeclaredType, Handle, TypeName};

#[derive(Debug, Clone)]
pub struct BufferCodec {
    /// Whether the instance a handle references changes hands with the call: a decoded one
    /// becomes JavaScript's, and an encoded one must be JavaScript's and passes to the callee.
    pub ownership: Ownership,
    /// The name a library gives the pointer type, such as `Gst.ClockID`. A handle decoded through
    /// the codec carries it, and only a handle that carries it encodes: not a handle of another
    /// name or of none, and not a typed array.
    pub name: Option<TypeName>,
}

impl BufferCodec {
    /// The pointer a handle references, refusing one that does not carry the codec's name.
    fn handle_ptr(&self, value: Unknown<'_>) -> anyhow::Result<*mut c_void> {
        let Some(expected) = &self.name else {
            return value::opaque_ptr(value, "buffer");
        };

        value::handle_ptr_checked(value, "buffer", |handle| {
            anyhow::ensure!(
                matches!(handle.declared_type(), Some(DeclaredType::Pointer(name)) if name == expected),
                ArgumentTypeError(format!(
                    "Expected a {expected} handle, got {}",
                    handle.declared_type().map_or_else(
                        || "a handle of no named type".to_owned(),
                        |type_| format!("a {type_} handle")
                    )
                ))
            );

            Ok(())
        })
    }

    /// The memory of a typed array, which only a pointer type without a name accepts.
    fn view(&self, env: Env, value: Unknown<'_>) -> anyhow::Result<Option<value::TypedView>> {
        if self.name.is_some() {
            return Ok(None);
        }

        Ok(value::TypedView::from_unknown(&env, value)?)
    }

    /// Encodes a pointer stored past the call that encodes it, which a view's memory cannot be.
    fn encode_stored(&self, env: Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        anyhow::ensure!(
            !value.is_typedarray()? && !value.is_dataview()?,
            ArgumentTypeError(
                "A typed array or DataView can lend its memory only to an argument of a native call"
                    .to_owned()
            )
        );
        self.encode(&env, value)
    }

    /// Passes the callee the instance an owned handle references and ends the handle, so passing
    /// it again throws instead of handing C an instance it has already taken.
    fn hand_over(&self, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        match value.get_type()? {
            ValueType::External => {
                let pointer = self.handle_ptr(value)?;
                value::read_handle(value)?.hand_over()?;
                Ok(ffi::Stash::Ptr(pointer))
            }
            ValueType::Null | ValueType::Undefined => Ok(ffi::Stash::Ptr(std::ptr::null_mut())),
            other => bail_expected!(
                format!(
                    "a native handle or null, got {}",
                    value::type_description(other)
                ),
                "buffer"
            ),
        }
    }
}

impl Encoder for BufferCodec {
    fn encode(&self, env: &Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        if self.ownership.is_full() {
            return self.hand_over(value);
        }
        if let Some(view) = self.view(*env, value)? {
            return super::view_lending::lend(&view);
        }
        match value.get_type()? {
            ValueType::External => Ok(ffi::Stash::Ptr(self.handle_ptr(value)?)),
            ValueType::Null | ValueType::Undefined => Ok(ffi::Stash::Ptr(std::ptr::null_mut())),
            other => match &self.name {
                Some(name) => {
                    bail_expected!(
                        format!(
                            "a {name} handle or null, got {}",
                            value::type_description(other)
                        ),
                        "buffer"
                    )
                }
                None => bail_expected!(
                    format!(
                        "an ArrayBufferView, native handle, or null, got {}",
                        value::type_description(other)
                    ),
                    "buffer"
                ),
            },
        }
    }

    fn encode_owned(&self, env: &Env, value: Unknown<'_>) -> anyhow::Result<ffi::Stash> {
        if self.ownership.is_full() {
            return self.hand_over(value);
        }
        match self.view(*env, value)? {
            Some(view) => Ok(ffi::Stash::Storage(owned_view_storage(&view))),
            None if value.get_type()? == ValueType::External => {
                let pointer = self.handle_ptr(value)?;
                let handle = value::read_handle(value)?;
                if handle.is_process_static() {
                    return Ok(ffi::Stash::Ptr(pointer));
                }
                let retained = handle.retain_owned()?;
                Ok(ffi::Stash::Storage(ffi::StashStorage::new(
                    pointer,
                    ffi::StashData::Handle(retained),
                )))
            }
            None => self.encode(env, value),
        }
    }
}

impl Decoder for BufferCodec {
    fn decode_call<'e>(&self, env: &'e Env, stash: &ffi::Stash) -> anyhow::Result<Unknown<'e>> {
        unsafe {
            self.read_value(
                env,
                stash.as_ptr("pointer return")?,
                "pointer return",
                self.ownership,
            )
        }
    }

    unsafe fn read_value<'e>(
        &self,
        env: &'e Env,
        ptr: *mut c_void,
        _context: &str,
        transfer: Ownership,
    ) -> anyhow::Result<Unknown<'e>> {
        if ptr.is_null() {
            return Ok(value::js_null(env)?);
        }
        let handle = if transfer.is_full() {
            Handle::owned_opaque(ptr)
        } else {
            Handle::from_glib_borrow(ptr)
        };
        Ok(value::handle_to_unknown(
            env,
            handle.with_declared_type(self.name.clone().map(DeclaredType::Pointer)),
        )?)
    }
}

impl PtrWriter for BufferCodec {
    fn write_value_to_ptr(
        &self,
        env: &Env,
        slot: ffi::Slot,
        value: Unknown<'_>,
        _init: SlotInit,
    ) -> anyhow::Result<Option<ffi::PendingTransfer>> {
        let encoded = self.encode_stored(*env, value)?;
        unsafe { slot.store(encoded.as_ptr("pointer value")?) };
        Ok(None)
    }

    fn write_return_to_ptr(
        &self,
        env: &Env,
        ret: ffi::Slot,
        value: &std::result::Result<Unknown<'_>, ()>,
    ) -> anyhow::Result<()> {
        let pointer = match value {
            Ok(value) => self.encode_stored(*env, *value)?.as_ptr("pointer return")?,
            Err(()) => std::ptr::null_mut(),
        };
        unsafe { ret.store(pointer) };
        Ok(())
    }
}
