use std::time::Duration;

use napi::Env;
use napi::bindgen_prelude::Unknown;
use napi_derive::napi;

use crate::host::node_env;
use crate::runloop;

/// Installs the Node environment and the `GLib` main-loop integration on the current thread, and
/// returns the buffer that text results reach the runtime through. Programs that `GLib` starts
/// inherit the process's open standard streams.
/// Call once before any other native function.
#[napi(catch_unwind, ts_return_type = "Uint8Array<SharedArrayBuffer>")]
pub fn init(env: &Env, dispatch_budget_ms: f64) -> napi::Result<Unknown<'_>> {
    let dispatch_budget = Duration::try_from_secs_f64(dispatch_budget_ms / 1_000.0)
        .ok()
        .filter(|budget| !budget.is_zero())
        .ok_or_else(|| {
            napi::Error::new(
                napi::Status::InvalidArg,
                "Dispatch budget must be a positive finite duration",
            )
        })?;
    inherit_standard_streams();
    node_env::install(*env)?;
    crate::ffi::match_info::type_();
    runloop::install(env, dispatch_budget)?;
    crate::value::text::install(env)
}

fn inherit_standard_streams() {
    for fd in [libc::STDIN_FILENO, libc::STDOUT_FILENO, libc::STDERR_FILENO] {
        // SAFETY: `F_GETFD` and `F_SETFD` read and change only the flags of the descriptor, and
        // fail without effect when it is not open.
        unsafe {
            let flags = libc::fcntl(fd, libc::F_GETFD);
            if flags >= 0 {
                libc::fcntl(fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC);
            }
        }
    }
}
