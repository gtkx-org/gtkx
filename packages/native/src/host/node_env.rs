use std::cell::{Cell, RefCell};

use napi::bindgen_prelude::{JsObjectValue as _, Unknown};
use napi::{Env, Status, sys};

use super::callback_error::CallbackErrorScope;
use super::release_queue;

thread_local! {
    static NODE_ENV: Cell<sys::napi_env> = const { Cell::new(std::ptr::null_mut()) };
    static ASYNC_CONTEXT: Cell<sys::napi_async_context> = const { Cell::new(std::ptr::null_mut()) };
    static RESOURCE_REF: Cell<sys::napi_ref> = const { Cell::new(std::ptr::null_mut()) };
    static ASYNC_DESTROY_ABORTS_IN_CLEANUP: Cell<bool> = const { Cell::new(false) };
    static COLLECTED_EXCEPTIONS: RefCell<Option<Vec<napi::Error>>> = const { RefCell::new(None) };
}

fn check(status: sys::napi_status, what: &str) -> napi::Result<()> {
    if status == sys::Status::napi_ok {
        return Ok(());
    }

    Err(napi::Error::new(
        Status::GenericFailure,
        format!("Failed to {what} while installing the Node environment (status {status})"),
    ))
}

unsafe fn install_dispatch_context(raw: sys::napi_env) -> napi::Result<()> {
    unsafe {
        let mut resource: sys::napi_value = std::ptr::null_mut();
        check(
            sys::napi_create_object(raw, &raw mut resource),
            "create the dispatch resource object",
        )?;

        let name = c"gtkx:dispatch";
        let mut resource_name: sys::napi_value = std::ptr::null_mut();
        check(
            sys::napi_create_string_utf8(raw, name.as_ptr(), 13, &raw mut resource_name),
            "name the dispatch resource",
        )?;

        let mut async_context: sys::napi_async_context = std::ptr::null_mut();
        check(
            sys::napi_async_init(raw, resource, resource_name, &raw mut async_context),
            "create the dispatch async context",
        )?;

        let mut resource_ref: sys::napi_ref = std::ptr::null_mut();
        if let Err(error) = check(
            sys::napi_create_reference(raw, resource, 1, &raw mut resource_ref),
            "retain the dispatch resource object",
        ) {
            sys::napi_async_destroy(raw, async_context);
            return Err(error);
        }

        ASYNC_CONTEXT.set(async_context);
        RESOURCE_REF.set(resource_ref);
    }

    Ok(())
}

pub fn install(env: Env) -> napi::Result<()> {
    if is_installed_on_current_thread() {
        return Ok(());
    }

    let async_destroy_aborts_in_cleanup = env.get_global()?.has_named_property("Deno")?;
    let raw = env.raw();
    unsafe { install_dispatch_context(raw) }?;
    NODE_ENV.set(raw);
    ASYNC_DESTROY_ABORTS_IN_CLEANUP.set(async_destroy_aborts_in_cleanup);

    // Registered before the runloop's own hook and therefore, since Node drains them
    // last-registered-first, run after it: nothing may reach the async context or the resource
    // reference once the environment they belong to is gone.
    if let Err(error) = env.add_env_cleanup_hook((), |()| uninstall()) {
        uninstall();
        return Err(error);
    }

    Ok(())
}

fn uninstall() {
    let raw = NODE_ENV.get();
    if raw.is_null() {
        return;
    }

    release_queue::retire();
    crate::value::wrapper::retire_borrows();
    let async_context = ASYNC_CONTEXT.replace(std::ptr::null_mut());
    let resource_ref = RESOURCE_REF.replace(std::ptr::null_mut());
    // SAFETY: `raw` is this thread's environment, which created the context and reference that
    // were just taken out of their slots, so each is released once.
    unsafe {
        // TODO: Deno's `napi_async_destroy` calls into JavaScript, which aborts the process inside
        // a cleanup hook, where no handle scope is open
        // (https://github.com/gtkx-org/gtkx/issues/1094). Remove the check once a Deno release
        // can destroy an async context from a cleanup hook.
        if !ASYNC_DESTROY_ABORTS_IN_CLEANUP.get() {
            sys::napi_async_destroy(raw, async_context);
        }
        sys::napi_delete_reference(raw, resource_ref);
    }
    NODE_ENV.set(std::ptr::null_mut());
}

pub fn is_installed_on_current_thread() -> bool {
    !NODE_ENV.with(Cell::get).is_null()
}

pub fn try_env() -> Option<Env> {
    let raw = NODE_ENV.with(Cell::get);
    if raw.is_null() || release_queue::is_retiring() {
        None
    } else {
        Some(Env::from_raw(raw))
    }
}

#[must_use]
pub fn env() -> Env {
    try_env().expect(
        "the Node environment was accessed from a thread it is not installed on; \
         marshal the call to the GLib main context first",
    )
}

pub fn invoke_on_install_thread(context: &'static str, work: impl FnOnce() + Send + 'static) {
    release_queue::invoke_current(context, work);
}

pub fn run_dispatch_scope<R>(dispatch: impl FnOnce() -> R) -> R {
    let raw = env().raw();

    unsafe {
        let mut handle_scope: sys::napi_handle_scope = std::ptr::null_mut();
        sys::napi_open_handle_scope(raw, &raw mut handle_scope);

        let mut resource: sys::napi_value = std::ptr::null_mut();
        sys::napi_get_reference_value(raw, RESOURCE_REF.with(Cell::get), &raw mut resource);

        let mut callback_scope: sys::napi_callback_scope = std::ptr::null_mut();
        let callback_open = sys::napi_open_callback_scope(
            raw,
            resource,
            ASYNC_CONTEXT.with(Cell::get),
            &raw mut callback_scope,
        ) == sys::Status::napi_ok;

        let result = {
            let _errors = CallbackErrorScope::open_reporting(Env::from_raw(raw));
            dispatch()
        };

        report_pending_exception(raw);

        if callback_open {
            sys::napi_close_callback_scope(raw, callback_scope);
        }
        sys::napi_close_handle_scope(raw, handle_scope);
        result
    }
}

/// Runs `work` and returns its result with the exceptions that callbacks threw meanwhile, for the
/// caller to throw. Node aborts the process when one is reported while it handles another uncaught
/// exception, as it does during the `exit` event of a process that an exception ends.
pub(crate) fn collect_exceptions<R>(work: impl FnOnce() -> R) -> (R, Vec<napi::Error>) {
    COLLECTED_EXCEPTIONS.set(Some(Vec::new()));
    let result = work();

    (result, COLLECTED_EXCEPTIONS.take().unwrap_or_default())
}

pub(crate) fn is_collecting_exceptions() -> bool {
    COLLECTED_EXCEPTIONS.with_borrow(Option::is_some)
}

/// Reports `exception` through Node's uncaught-exception channel, or keeps it for the caller of
/// [`collect_exceptions`].
///
/// # Safety
///
/// `exception` must be a live value of `raw`, the environment installed on this thread.
unsafe fn report_exception(raw: sys::napi_env, exception: sys::napi_value) {
    if !is_collecting_exceptions() {
        // SAFETY: the caller passes a live value of `raw`.
        unsafe { sys::napi_fatal_exception(raw, exception) };
        return;
    }
    // SAFETY: as above.
    let thrown = unsafe { Unknown::from_raw_unchecked(raw, exception) };
    let error = napi::Error::from_unknown_without_coercion(thrown);
    COLLECTED_EXCEPTIONS.with_borrow_mut(|collected| collected.get_or_insert_default().push(error));
}

pub(crate) fn report_pending_exception(raw: sys::napi_env) {
    unsafe {
        let mut pending = false;
        if sys::napi_is_exception_pending(raw, &raw mut pending) != sys::Status::napi_ok || !pending
        {
            return;
        }
        let mut exception: sys::napi_value = std::ptr::null_mut();
        if sys::napi_get_and_clear_last_exception(raw, &raw mut exception) != sys::Status::napi_ok {
            return;
        }
        report_exception(raw, exception);
    }
}

pub fn raise_fatal(message: &str) {
    let Some(env) = try_env() else {
        return;
    };

    let raw = env.raw();
    let error = napi::Error::new(Status::GenericFailure, message.to_owned());

    unsafe {
        let mut handle_scope: sys::napi_handle_scope = std::ptr::null_mut();
        if sys::napi_open_handle_scope(raw, &raw mut handle_scope) != sys::Status::napi_ok {
            return;
        }
        report_exception(raw, napi::JsError::from(error).into_value(raw));
        sys::napi_close_handle_scope(raw, handle_scope);
    }
}
