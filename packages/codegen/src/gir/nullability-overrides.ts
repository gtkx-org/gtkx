const PARAMETER_NULLABILITY_OVERRIDES: Map<string, boolean> = new Map([
    /* TODO: Accept NULL, which removes the action widget, until GTK annotates this parameter as nullable.
     * Remove once every GTK release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/1085
     */
    ["gtk_notebook_set_action_widget:widget", true],
    /* TODO: Accept NULL, which disconnects the search bar's entry, until GTK annotates this parameter as nullable.
     * Remove once every GTK release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/1569
     */
    ["gtk_search_bar_connect_entry:entry", true],
    /* TODO: Accept NULL, which selects polkit's default object path, until polkit annotates this parameter as nullable.
     * Remove once every polkit release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/1307
     */
    ["polkit_agent_listener_register:object_path", true],
    ["polkit_agent_listener_register_with_options:object_path", true],
    /* Unregistering reads through the registration handle, but GIR marks every gpointer parameter nullable.
     */
    ["polkit_agent_listener_unregister:registration_handle", false],
]);

export { PARAMETER_NULLABILITY_OVERRIDES };
