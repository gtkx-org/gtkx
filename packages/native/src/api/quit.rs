use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::host::node_env;
use crate::runloop;
use crate::value::{self, wrapper};

/// Ends the objects that only their JavaScript wrappers still reference, while JavaScript can still
/// run, and tears down the `GLib` main loop integration installed by `init`. `getFieldHandles`
/// returns the handles of the objects the fields of a registered class's instance hold, which stay
/// alive as long as native code keeps the instance.
#[napi(
    catch_unwind,
    ts_args_type = "getFieldHandles: (instance: object) => ExternalObject<Handle>[]"
)]
pub fn quit(get_field_handles: Function<'_, Object<'_>, Vec<Unknown<'_>>>) -> Result<()> {
    crate::handle::begin_quit();
    let released = if node_env::try_env().is_some() {
        node_env::run_dispatch_scope(move || {
            wrapper::release_unowned(&move |instance| {
                let mut objects = Vec::new();
                for handle in get_field_handles.call(instance)? {
                    objects.extend(value::read_handle(handle)?.acquire_lease().ok().flatten());
                }

                Ok(objects)
            })
        })
    } else {
        Ok(())
    };
    runloop::teardown();
    released
}
