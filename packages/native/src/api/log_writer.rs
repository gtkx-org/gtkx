use std::cell::RefCell;
use std::ffi::{CStr, c_void};
use std::rc::Rc;
use std::sync::Once;

use glib::ffi::{GLogField, GLogLevelFlags, GLogWriterOutput};
use napi::Env;
use napi::bindgen_prelude::{FnArgs, Function, JsObjectValue as _, Object};
use napi_derive::napi;

use crate::ffi::codec::{keep_lent_originals, lends_javascript_memory};
use crate::host::callback_error::CallbackErrorScope;
use crate::host::panic_handler::guard_ffi_boundary;
use crate::host::{node_env, release_queue};
use crate::value::{self, ClosureHandle};

type Writer<'e> = Function<'e, FnArgs<(GLogLevelFlags, Object<'e>)>, bool>;

thread_local! {
    static WRITER: RefCell<Option<Rc<ClosureHandle>>> = const { RefCell::new(None) };
}

static INSTALL: Once = Once::new();

/// Sets the function that writes the structured log messages logged on this thread, or removes it
/// with `null`. The first function set becomes `GLib`'s writer function, which a process can set
/// only once. The function receives each message's level and its fields, each copied into a
/// `Uint8Array` without the NUL that ends a string, or `null` when logged as zero bytes, and
/// returns whether it handled the message. `GLib`'s default writer writes a message the function
/// leaves unhandled or throws on, and every message logged on another thread, while no function is
/// set, or while JavaScript cannot run.
#[napi(catch_unwind)]
pub fn set_log_writer(
    env: &Env,
    #[napi(
        ts_arg_type = "((logLevel: number, fields: Record<string, Uint8Array<ArrayBuffer> | null>) => boolean) | null"
    )]
    writer: Option<Writer<'_>>,
) -> napi::Result<()> {
    let Some(writer) = writer else {
        WRITER.take();
        return Ok(());
    };
    WRITER.set(Some(Rc::new(ClosureHandle::from_js_value(env, &writer)?)));
    // SAFETY: `write` has the signature of a `GLogWriterFunc` and takes no user data.
    INSTALL.call_once(|| unsafe {
        glib::ffi::g_log_set_writer_func(Some(write), std::ptr::null_mut(), None);
    });

    Ok(())
}

/// Drops this thread's writer before the environment it belongs to goes away.
pub(crate) fn retire() {
    WRITER.take();
}

/// The writer set on this thread, with the environment to call it in, while JavaScript can run.
fn javascript_writer() -> Option<(Env, Rc<ClosureHandle>)> {
    let writer = WRITER
        .try_with(|writer| writer.borrow().clone())
        .ok()
        .flatten()?;
    let env = node_env::try_env()?;

    (release_queue::is_on_own_stack() && !lends_javascript_memory()).then_some((env, writer))
}

/// Calls `writer` with a message and returns whether it handled the message.
fn call_writer(
    env: Env,
    writer: &ClosureHandle,
    level: GLogLevelFlags,
    fields: &[GLogField],
) -> napi::Result<bool> {
    keep_lent_originals();
    let _javascript = release_queue::mark_activity(false);
    env.run_in_scope(|| {
        let writer: Writer<'_> = writer.get(&env)?;
        writer.call((level, fields_object(&env, fields)?).into())
    })
}

/// Copies a message's fields into an object of byte arrays, as GJS passes them to its writer.
fn fields_object<'e>(env: &'e Env, fields: &[GLogField]) -> napi::Result<Object<'e>> {
    let mut object = Object::new(env)?;
    for field in fields {
        // SAFETY: `GLib` gives every field a NUL-terminated key, and a value of `length` bytes, or
        // a NUL-terminated one when `length` is negative.
        let value = match usize::try_from(field.length) {
            Ok(0) => value::js_null(env)?,
            Ok(length) => unsafe { value::js_byte_array(env, field.value.cast(), length) }?,
            Err(_) => unsafe {
                value::js_byte_array(env, field.value.cast(), libc::strlen(field.value.cast()))
            }?,
        };
        let key = unsafe { CStr::from_ptr(field.key) }.to_string_lossy();
        object.set_named_property(&key, value)?;
    }

    Ok(object)
}

/// `GLib`'s writer function once a writer is first set: passes a message to the JavaScript writer
/// while one can run, and to `GLib`'s default writer when none runs or it does not handle the
/// message. The default writer writes a message before the error of a writer that throws on it
/// propagates, so that the message is not lost if the error ends the process.
unsafe extern "C" fn write(
    level: GLogLevelFlags,
    fields: *const GLogField,
    n_fields: usize,
    user_data: *mut c_void,
) -> GLogWriterOutput {
    // SAFETY: these are the arguments `GLib` called this writer with.
    let write_default =
        || unsafe { glib::ffi::g_log_writer_default(level, fields, n_fields, user_data) };
    guard_ffi_boundary("log writer", || {
        let Some((env, writer)) = javascript_writer() else {
            return write_default();
        };
        // SAFETY: `GLib` gives a writer `n_fields` fields, which stay valid until it returns.
        let fields = unsafe { std::slice::from_raw_parts(fields, n_fields) };
        match call_writer(env, &writer, level, fields) {
            Ok(true) => glib::ffi::G_LOG_WRITER_HANDLED,
            Ok(false) => write_default(),
            Err(error) => {
                let output = write_default();
                CallbackErrorScope::deliver_thrown(env, error, "The log writer");
                output
            }
        }
    })
    .unwrap_or_else(write_default)
}
