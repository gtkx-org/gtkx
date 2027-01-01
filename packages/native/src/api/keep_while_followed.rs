use glib::prelude::*;
use glib::signal::signal_has_handler_pending;
use glib::subclass::SignalId;
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::defer_finalization::{live_object, retain_until_finalized};
use crate::api::native_result;
use crate::handle::Handle;
use crate::value::External;

fn model_key() -> glib::Quark {
    glib::Quark::from_static_str(glib::gstr!("gtkx-followed-model"))
}

fn is_followed(model: &glib::Object) -> bool {
    SignalId::lookup("items-changed", model.type_())
        .is_some_and(|signal| signal_has_handler_pending(model, signal, None, true))
}

/// Makes the model that [`keep_while_followed`] set for `object` keep it, if something follows that
/// model. The wrapper of `object` must still hold its reference.
pub(crate) fn pass_to_followed_model(object: &glib::Object) {
    // SAFETY: only `keep_while_followed` sets data under this key, always a weak reference.
    let model = unsafe { object.qdata::<glib::WeakRef<glib::Object>>(model_key()) }
        .and_then(|model| unsafe { model.as_ref() }.upgrade());

    if let Some(model) = model.filter(is_followed) {
        retain_until_finalized(&model, object.clone());
    }
}

/// Keeps `object` after its wrapper lets it go, until `model` is finalized, if something then
/// follows the changes of `model`, such as a list that shows its items. Without a follower, `object`
/// ends as usual. An object has one such model: a later call replaces it.
#[napi(catch_unwind)]
pub fn keep_while_followed(object: &External<Handle>, model: &External<Handle>) -> Result<()> {
    let _object_lease = native_result("keepWhileFollowed", object.acquire_lease())?;
    let _model_lease = native_result("keepWhileFollowed", model.acquire_lease())?;
    let object = live_object("keepWhileFollowed", object)?;
    let model = live_object("keepWhileFollowed", model)?;

    // SAFETY: nothing else uses this key, and the data is only read as the type it is set with.
    unsafe { object.set_qdata(model_key(), model.downgrade()) };

    Ok(())
}
