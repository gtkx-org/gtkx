use napi_derive::napi;

use crate::host::{node_env, release_queue};

/// Runs the callbacks that other threads called and wait for this thread to run, as the next turn
/// of the main loop would, before a native call that waits for one of those threads. An exception
/// one of them throws is uncaught, as in the main loop.
#[napi(catch_unwind)]
pub fn run_waiting_callbacks() {
    node_env::run_dispatch_scope(|| release_queue::owner().dispatch());
}
