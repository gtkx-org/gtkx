//! Asks the JavaScript engine for a garbage collection once an object waits for one.

use std::cell::RefCell;
use std::time::Duration;

use super::node_env;

/// How long an object can wait for its collection, which every object that starts to wait in the
/// meantime shares. A shorter delay releases sooner, and collects more often in a program that
/// keeps dropping objects.
const DELAY: Duration = Duration::from_secs(5);

/// The external memory reported to ask for a collection. V8 marks the heap in small steps beside the
/// program once a report passes a limit, which grows with the heap on Deno. It stops the program for
/// the whole collection once a report passes half the heap's maximum size, which on Node takes a
/// machine with 2 GiB of memory or less.
const PRESSURE: i64 = 512 * 1024 * 1024;

thread_local! {
    static REQUEST: RefCell<Option<glib::Source>> = const { RefCell::new(None) };
}

/// Requests a collection within [`DELAY`] for an object that only its wrapper still references: an
/// idle program allocates too little for the engine to run one by itself.
pub(crate) fn request() {
    REQUEST.with_borrow_mut(|request| {
        if request
            .as_ref()
            .is_some_and(|source| !source.is_destroyed())
        {
            return;
        }
        let source = glib::timeout_source_new(
            DELAY,
            Some("garbage collection"),
            glib::Priority::DEFAULT_IDLE,
            || {
                start();
                glib::ControlFlow::Break
            },
        );
        source.attach(Some(&glib::MainContext::default()));
        *request = Some(source);
        crate::runloop::request_dispatch();
    });
}

/// Reports external memory and takes it back at once. Node-API has no call that asks for a
/// collection, but an engine collects when the memory outside its heap grows.
fn start() {
    let Some(env) = node_env::try_env() else {
        return;
    };
    if env.adjust_external_memory(PRESSURE).is_ok() {
        let _ = env.adjust_external_memory(-PRESSURE);
    }
}
