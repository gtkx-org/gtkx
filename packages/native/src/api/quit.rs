use napi::Env;
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::host::node_env;
use crate::runloop;
use crate::value::{self, wrapper};

/// Ends the objects that only their JavaScript wrappers still reference, while JavaScript can still
/// run, and tears down the `GLib` main loop integration installed by `init`. `getFieldHandles`
/// returns the handles of the objects the fields of a registered class's instance hold, which stay
/// alive until the instance is finalized. Returns the exceptions that callbacks threw meanwhile.
#[napi(
    catch_unwind,
    ts_args_type = "getFieldHandles: (instance: object) => ExternalObject<Handle>[]",
    ts_return_type = "unknown[]"
)]
pub fn quit<'env>(
    env: &'env Env,
    get_field_handles: Function<'env, Object<'env>, Vec<Unknown<'env>>>,
) -> Result<Vec<Unknown<'env>>> {
    crate::handle::begin_quit();
    let (released, mut exceptions) = if node_env::try_env().is_some() {
        node_env::collect_exceptions(move || {
            node_env::run_dispatch_scope(|| {
                wrapper::release_unowned(&|instance| {
                    let mut objects = Vec::new();
                    for handle in get_field_handles.call(instance)? {
                        objects.extend(value::read_handle(handle)?.acquire_lease().ok().flatten());
                    }

                    Ok(objects)
                })
            })
        })
    } else {
        (Ok(()), Vec::new())
    };
    runloop::teardown();
    exceptions.extend(released.err());

    exceptions
        .into_iter()
        .map(|exception| exception.into_unknown(env))
        .collect()
}
