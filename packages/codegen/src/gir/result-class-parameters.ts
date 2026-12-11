import type { GirFunction } from "./function.js";
import type { GirParameter } from "./parameter.js";

/**
 * The GType parameters, keyed by `<C identifier>:<parameter>`, that name the class of the instance or value a call
 * returns. GIR types such a result as the base type every class the parameter accepts derives from.
 */
const RESULT_CLASS_PARAMETERS: Set<string> = new Set([
    "g_initable_newv:object_type",
    "g_object_newv:object_type",
    "gdk_clipboard_read_value_async:type",
    "gdk_content_deserialize_async:type",
    "gdk_drop_read_value_async:type",
    "ges_clip_find_track_element:type",
    "gst_registry_find_feature:type",
    "gtk_widget_get_ancestor:widget_type",
    "json_construct_gobject:gtype",
    "json_gobject_deserialize:gtype",
    "json_gobject_from_data:gtype",
    "nm_connection_get_setting:setting_type",
    "panel_workbench_find_workspace_typed:workspace_type",
    "secret_service_open:service_gtype",
    "secret_service_open_sync:service_gtype",
    "soup_auth_new:type",
    "soup_session_get_feature:feature_type",
    "soup_session_get_feature_for_message:feature_type",
    "wp_session_item_get_associated_proxy:proxy_type",
    "wp_transition_new:type",
    "wp_transition_new_closure:type",
]);

/** The parameter whose GType names the class of what `fn` returns, which its declaration types the result from. */
const resultClassParameter = (fn: GirFunction): GirParameter | undefined =>
    fn.parameters.find((parameter) => RESULT_CLASS_PARAMETERS.has(`${fn.cIdentifier ?? ""}:${parameter.name}`));

export { resultClassParameter };
