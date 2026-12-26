/** The name of the pointer that a callable returns, keyed by its C identifier. */
const RETURN_OPAQUE_HANDLE_OVERRIDES: Map<string, string> = new Map([
    /* Polkit declares the registration handle as a bare gpointer. Naming it lets JavaScript hold the handle and
     * pass it back to unregister, and to nothing else.
     */
    ["polkit_agent_listener_register", "PolkitAgent.RegistrationHandle"],
    ["polkit_agent_listener_register_with_options", "PolkitAgent.RegistrationHandle"],
]);

/**
 * The name of a pointer parameter, keyed by `<C identifier>:<parameter>` or, for a virtual method,
 * `<class struct C type>.<virtual method>:<parameter>`.
 */
const PARAMETER_OPAQUE_HANDLE_OVERRIDES: Map<string, string> = new Map([
    /* Unregistering takes back the registration handle that registering returns.
     */
    ["polkit_agent_listener_unregister:registration_handle", "PolkitAgent.RegistrationHandle"],
    /* GIO declares the tag that a write passes to a settings backend as a bare gpointer. Naming it lets a backend pass
     * the tag on when it announces the change, which GIO compares with its own to skip the settings that wrote it.
     */
    ["GSettingsBackendClass.reset:origin_tag", "Gio.SettingsOriginTag"],
    ["GSettingsBackendClass.write:origin_tag", "Gio.SettingsOriginTag"],
    ["GSettingsBackendClass.write_tree:origin_tag", "Gio.SettingsOriginTag"],
    ["g_settings_backend_changed:origin_tag", "Gio.SettingsOriginTag"],
    ["g_settings_backend_changed_tree:origin_tag", "Gio.SettingsOriginTag"],
    ["g_settings_backend_keys_changed:origin_tag", "Gio.SettingsOriginTag"],
    ["g_settings_backend_path_changed:origin_tag", "Gio.SettingsOriginTag"],
]);

export { PARAMETER_OPAQUE_HANDLE_OVERRIDES, RETURN_OPAQUE_HANDLE_OVERRIDES };
