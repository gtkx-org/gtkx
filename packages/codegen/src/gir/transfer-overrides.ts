import type { ParameterTransfer } from "./parameter.js";

const RETURN_TRANSFER_OVERRIDES: Map<string, ParameterTransfer> = new Map([
    /* TODO: Keep borrowed ownership until GObject GIR acknowledges reset returns its input storage.
     * https://github.com/gtkx-org/gtkx/issues/757
     */
    ["g_value_reset", "none"],
    ["ostree_repo_finder_resolve_finish", "container"],
    ["ostree_repo_finder_resolve_all_finish", "container"],
    ["ostree_sign_get_all", "container"],
    /* TODO: Own the new animation these constructors return until libadwaita annotates them as transfer full.
     * Remove once every libadwaita release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/1370
     */
    ["adw_spring_animation_new", "full"],
    ["adw_timed_animation_new", "full"],
]);

const PARAMETER_TRANSFER_OVERRIDES: Map<string, ParameterTransfer> = new Map([
    /* This constructor copies the array and takes each element, but its metadata transfers the array too.
     */
    ["gdk_content_provider_new_union:providers", "elements"],
    /* Unregistering frees the registration handle, but its metadata only lends it.
     */
    ["polkit_agent_listener_unregister:registration_handle", "full"],
    /* TODO: Borrow the type name, which the metadata still owns, until WirePlumber annotates it as transfer none.
     * Remove once every WirePlumber release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/1486
     */
    ["wp_metadata_find:type", "none"],
]);

export { PARAMETER_TRANSFER_OVERRIDES, RETURN_TRANSFER_OVERRIDES };
