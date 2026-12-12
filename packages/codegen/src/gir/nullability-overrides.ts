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
    /* TODO: Accept NULL, which these setters take to clear or reset their property, until their libraries annotate the
     * parameters as nullable. Remove each once every release of its library that GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/1756
     */
    ["gtk_image_set_from_gicon:icon", true],
    ["gtk_range_set_adjustment:adjustment", true],
    ["gtk_scale_button_set_adjustment:adjustment", true],
    ["gtk_spin_button_set_adjustment:adjustment", true],
    ["gtk_entry_set_buffer:buffer", true],
    ["gtk_text_set_buffer:buffer", true],
    ["gtk_color_dialog_button_set_dialog:dialog", true],
    ["gtk_font_dialog_button_set_dialog:dialog", true],
    ["gtk_stack_sidebar_set_stack:stack", true],
    ["gdk_toplevel_set_transient_for:parent", true],
    ["gtk_source_completion_cell_set_paintable:paintable", true],
    ["gtk_source_completion_cell_set_widget:child", true],
    ["gtk_source_map_set_view:view", true],
    ["gtk_source_mark_attributes_set_gicon:gicon", true],
    ["gtk_source_mark_attributes_set_pixbuf:pixbuf", true],
    ["gtk_source_snippet_chunk_set_context:context", true],
    ["spelling_text_buffer_adapter_set_checker:checker", true],
    ["shumate_tile_set_paintable:paintable", true],
    ["soup_server_set_tls_certificate:certificate", true],
    ["soup_server_set_tls_database:tls_database", true],
    ["ges_timeline_element_set_parent:parent", true],
    ["ges_timeline_element_set_timeline:timeline", true],
    ["as_review_set_date:date", true],
    ["pk_progress_set_package:package", true],
    ["pk_progress_set_item_progress:item_progress", true],
    ["i_cal_object_set_owner:owner", true],
    /* TODO: Accept NULL, which selects polkit's default object path, until polkit annotates this parameter as nullable.
     * Remove once every polkit release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/1307
     */
    ["polkit_agent_listener_register:object_path", true],
    ["polkit_agent_listener_register_with_options:object_path", true],
    /* Unregistering reads through the registration handle, but GIR marks every gpointer parameter nullable.
     */
    ["polkit_agent_listener_unregister:registration_handle", false],
    /* libadwaita annotates these nullable, but once a default response is set it looks NULL up in a string hash table,
     * which crashes, and it has no other way to clear the default response.
     * https://github.com/gtkx-org/gtkx/issues/1888
     */
    ["adw_alert_dialog_set_default_response:response", false],
    ["adw_message_dialog_set_default_response:response", false],
    /* GIR leaves these pointers without a direction and marks them nullable because the caller may pass NULL. The
     * callee stores a value through them that is never NULL.
     */
    ["flatpak_installation_update_appstream_full_sync:out_changed", false],
    ["flatpak_installation_update_appstream_sync:out_changed", false],
    ["g_io_channel_read_line_string:terminator_pos", false],
    ["nm_wireguard_peer_get_allowed_ip:out_is_valid", false],
    ["vte_event_context_get_coordinates:x", false],
    ["vte_event_context_get_coordinates:y", false],
    ["xdp_portal_dynamic_launcher_get_icon:out_icon_format", false],
    ["xdp_portal_dynamic_launcher_get_icon:out_icon_size", false],
    /* A tag demuxer that asks for more data stores no tags. */
    ["GstTagDemuxClass.parse_tag:tags", true],
]);

export { PARAMETER_NULLABILITY_OVERRIDES };
