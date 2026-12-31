use std::cell::{Cell, RefCell};

use napi::Env;
use napi::bindgen_prelude::{
    FnArgs, Function, JsObjectValue as _, Object, ToNapiValue as _, Unknown,
};

use super::error_reporter::ReportErr as _;
use super::node_env::{is_collecting_exceptions, report_pending_exception};
use super::release_queue::{self, ActivityScope};

#[derive(Default)]
struct ErrorSlot {
    /// The scope the slot belongs to, or `None` outside any.
    scope: Option<u64>,
    reporting: bool,
    /// How many main loop dispatches the scope was opened inside.
    depth: i32,
    error: Option<napi::Error>,
}

impl ErrorSlot {
    /// Whether an exception thrown now waits for the call that opened the scope to return. One from
    /// a callback that a main loop dispatches meanwhile does not: that loop may run until the
    /// callback ends it, and the callback has no JavaScript caller to throw to.
    fn keeps_errors(&self) -> bool {
        self.scope.is_some() && !self.reporting && glib::main_depth() == self.depth
    }
}

thread_local! {
    static CALLBACK_ERROR: RefCell<ErrorSlot> = const {
        RefCell::new(ErrorSlot { scope: None, reporting: false, depth: 0, error: None })
    };
    static LAST_SCOPE: Cell<u64> = const { Cell::new(0) };
}

pub(crate) struct CallbackErrorScope {
    env: Env,
    outer: ErrorSlot,
    _activity: ActivityScope,
}

impl CallbackErrorScope {
    /// Opens the scope of a JavaScript call into native code that can run library code. Such a call
    /// can also change `GLib` state, so it asks the runloop to look at the main context again.
    pub(crate) fn open(env: Env) -> Self {
        crate::runloop::request_dispatch();
        Self::arm(env, false)
    }

    pub(crate) fn open_reporting(env: Env) -> Self {
        Self::arm(env, true)
    }

    fn arm(env: Env, reporting: bool) -> Self {
        let scope = LAST_SCOPE.get() + 1;
        LAST_SCOPE.set(scope);
        let active = ErrorSlot {
            scope: Some(scope),
            reporting,
            depth: glib::main_depth(),
            error: None,
        };
        Self {
            env,
            outer: CALLBACK_ERROR.with(|slot| slot.replace(active)),
            _activity: release_queue::mark_activity(true),
        }
    }

    pub(crate) fn has_error() -> bool {
        CALLBACK_ERROR.with_borrow(|slot| slot.error.is_some())
    }

    /// The scope that would keep an exception thrown now until its call returns, or `None` when the
    /// exception would be reported at once.
    pub(crate) fn keeping() -> Option<u64> {
        CALLBACK_ERROR.with_borrow(|slot| slot.scope.filter(|_| slot.keeps_errors()))
    }

    /// Passes on the exception that `subject`, a function C called, threw. One that is kept or
    /// collected is printed at once, since C may end the process before JavaScript receives it.
    pub(crate) fn deliver_thrown(env: Env, error: napi::Error, subject: &str) {
        if Self::keeping().is_some() || is_collecting_exceptions() {
            print_error(env, &error, subject)
                .map_err(anyhow::Error::from)
                .report_err("printing a callback failure");
        }
        Self::deliver(env, error);
    }

    pub(crate) fn deliver(env: Env, error: napi::Error) {
        let (unstored, reporting) = CALLBACK_ERROR.with_borrow_mut(|slot| {
            if !slot.keeps_errors() {
                return (Some(error), slot.scope.is_some());
            }
            if slot.error.is_none() {
                slot.error = Some(error);
            }
            (None, false)
        });
        if let Some(error) = unstored {
            env.throw(error)
                .map_err(anyhow::Error::from)
                .report_err("propagating callback failure");
            if reporting {
                report_pending_exception(env.raw());
            }
        }
    }
}

fn print_error(env: Env, error: &napi::Error, subject: &str) -> napi::Result<()> {
    let thrown = error.try_clone()?.into_unknown(&env)?;
    let console: Object<'_> = env.get_global()?.get_named_property("console")?;
    let print: Function<'_, FnArgs<(String, Unknown<'_>)>, Unknown<'_>> =
        console.get_named_property("error")?;

    print
        .apply(
            console,
            (
                format!("[gtkx:native] {subject} threw an exception:"),
                thrown,
            )
                .into(),
        )
        .map(drop)
}

impl Drop for CallbackErrorScope {
    fn drop(&mut self) {
        let active = CALLBACK_ERROR.with(|slot| slot.replace(std::mem::take(&mut self.outer)));
        if let Some(error) = active.error {
            self.env
                .throw(error)
                .map_err(anyhow::Error::from)
                .report_err("propagating callback failure");
        }
    }
}
