const RETURN_OPAQUE_HANDLE_OVERRIDES: Map<string, string> = new Map([
    /* Polkit declares the registration handle as a bare gpointer. Naming it lets JavaScript hold the handle and
     * pass it back to unregister, and to nothing else.
     */
    ["polkit_agent_listener_register", "PolkitAgent.RegistrationHandle"],
    ["polkit_agent_listener_register_with_options", "PolkitAgent.RegistrationHandle"],
]);

const PARAMETER_OPAQUE_HANDLE_OVERRIDES: Map<string, string> = new Map([
    /* Unregistering takes back the registration handle that registering returns.
     */
    ["polkit_agent_listener_unregister:registration_handle", "PolkitAgent.RegistrationHandle"],
]);

export { PARAMETER_OPAQUE_HANDLE_OVERRIDES, RETURN_OPAQUE_HANDLE_OVERRIDES };
