const RETURN_OPAQUE_HANDLE_OVERRIDES: Map<string, string> = new Map([
    ["polkit_agent_listener_register", "PolkitAgent.RegistrationHandle"],
    ["polkit_agent_listener_register_with_options", "PolkitAgent.RegistrationHandle"],
]);

const PARAMETER_OPAQUE_HANDLE_OVERRIDES: Map<string, string> = new Map([
    ["polkit_agent_listener_unregister:registration_handle", "PolkitAgent.RegistrationHandle"],
    ["GSettingsBackendClass.reset:origin_tag", "Gio.SettingsOriginTag"],
    ["GSettingsBackendClass.write:origin_tag", "Gio.SettingsOriginTag"],
    ["GSettingsBackendClass.write_tree:origin_tag", "Gio.SettingsOriginTag"],
    ["g_settings_backend_changed:origin_tag", "Gio.SettingsOriginTag"],
    ["g_settings_backend_changed_tree:origin_tag", "Gio.SettingsOriginTag"],
    ["g_settings_backend_keys_changed:origin_tag", "Gio.SettingsOriginTag"],
    ["g_settings_backend_path_changed:origin_tag", "Gio.SettingsOriginTag"],
]);

export { PARAMETER_OPAQUE_HANDLE_OVERRIDES, RETURN_OPAQUE_HANDLE_OVERRIDES };
