/**
 * Whether a parameter, keyed `<function>:<parameter>`, takes NULL, or a return value, keyed `<function>:return`, can be
 * NULL, in place of what its library's GIR records.
 */
const NULLABILITY_OVERRIDES: Map<string, boolean> = new Map([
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
    /* TODO: Accept NULL, which a connection that is not a message bus connection needs, until GIO annotates this
     * parameter as nullable. Remove once every GLib release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/2153
     */
    ["g_dbus_object_manager_client_new:name", true],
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
    /* TODO: Accept NULL, which passes GST_ANALYTICS_MTD_TYPE_ANY, the wildcard that matches any type of analytics
     * metadata, until GStreamer annotates these parameters as nullable.
     * Remove once every GStreamer release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/2106
     */
    ["gst_analytics_mtd_type_get_name:type", true],
    ["gst_analytics_relation_meta_get_mtd:type", true],
    /* Unregistering reads through the registration handle, but GIR marks every gpointer parameter nullable.
     */
    ["polkit_agent_listener_unregister:registration_handle", false],
    /* libadwaita annotates these nullable, but once a default response is set it looks NULL up in a string hash table,
     * which crashes, and it has no other way to clear the default response.
     * https://github.com/gtkx-org/gtkx/issues/1888
     */
    ["adw_alert_dialog_set_default_response:response", false],
    ["adw_message_dialog_set_default_response:response", false],
    /* Their libraries annotate these nullable, but the setters return early with a critical on NULL.
     * https://github.com/gtkx-org/gtkx/issues/1892
     */
    ["adw_alert_dialog_set_heading:heading", false],
    ["adw_message_dialog_set_heading:heading", false],
    ["gdk_memory_texture_builder_set_bytes:bytes", false],
    ["g_notification_set_body:body", false],
    /* GIR marks these non-nullable already, but their properties hold NULL by default or are typed nullable, so the
     * properties and their constructor and JSX props took a NULL that the setters refuse with a critical.
     * https://github.com/gtkx-org/gtkx/issues/1892
     */
    ["adw_animation_set_target:target", false],
    ["adw_carousel_set_scroll_params:params", false],
    ["adw_flap_set_reveal_params:params", false],
    ["adw_leaflet_set_child_transition_params:params", false],
    ["adw_leaflet_set_visible_child:visible_child", false],
    ["adw_leaflet_set_visible_child_name:name", false],
    ["adw_multi_layout_view_set_layout:layout", false],
    ["adw_preferences_dialog_set_visible_page:page", false],
    ["adw_preferences_window_set_visible_page:page", false],
    ["adw_split_button_set_icon_name:icon_name", false],
    ["adw_split_button_set_label:label", false],
    ["adw_spring_animation_set_spring_params:spring_params", false],
    ["adw_tab_view_set_default_icon:default_icon", false],
    ["adw_tab_view_set_selected_page:selected_page", false],
    ["adw_view_stack_pages_set_selected_page:page", false],
    ["adw_view_stack_set_visible_child:child", false],
    ["cloud_providers_account_exporter_set_action_group:action_group", false],
    ["cloud_providers_account_exporter_set_icon:icon", false],
    ["cloud_providers_account_exporter_set_menu_model:menu_model", false],
    ["gdk_dmabuf_texture_builder_set_display:display", false],
    ["gdk_gl_texture_builder_set_color_state:color_state", false],
    ["gdk_memory_texture_builder_set_color_state:color_state", false],
    ["gdk_toplevel_set_title:title", false],
    ["geocode_forward_set_search_area:box", false],
    ["ges_pipeline_set_timeline:timeline", false],
    ["g_application_set_version:version", false],
    ["g_simple_action_set_state:value", false],
    ["gst_object_set_parent:parent", false],
    ["gtk_alert_dialog_set_buttons:labels", false],
    ["gtk_alert_dialog_set_detail:detail", false],
    ["gtk_alert_dialog_set_message:message", false],
    ["gtk_button_set_icon_name:icon_name", false],
    ["gtk_calendar_set_date:date", false],
    ["gtk_color_button_set_rgba:rgba", false],
    ["gtk_color_chooser_set_rgba:color", false],
    ["gtk_color_dialog_button_set_rgba:color", false],
    ["gtk_color_dialog_set_title:title", false],
    ["gtk_editable_set_text:text", false],
    ["gtk_entry_buffer_set_text:chars", false],
    ["gtk_file_dialog_set_title:title", false],
    ["gtk_font_chooser_set_font:fontname", false],
    ["gtk_font_dialog_button_set_font_desc:font_desc", false],
    ["gtk_font_dialog_set_title:title", false],
    ["gtk_link_button_set_uri:uri", false],
    ["gtk_mount_operation_set_display:display", false],
    ["gtk_print_dialog_set_accept_label:accept_label", false],
    ["gtk_print_dialog_set_page_setup:page_setup", false],
    ["gtk_print_dialog_set_print_settings:print_settings", false],
    ["gtk_print_dialog_set_title:title", false],
    ["gtk_print_unix_dialog_set_page_setup:page_setup", false],
    ["gtk_stack_set_visible_child:child", false],
    ["gtk_style_context_set_display:display", false],
    ["gtk_text_buffer_set_text:text", false],
    ["gtk_window_set_display:display", false],
    ["panel_frame_set_visible_child:widget", false],
    ["shumate_vector_renderer_set_sprite_sheet:sprites", false],
    /* libadwaita annotates these getters nullable, but they never return NULL: each property starts as an empty
     * string, and its setter stores NULL as an empty string or refuses it, so the properties read no NULL.
     * https://github.com/gtkx-org/gtkx/issues/1960
     */
    ["adw_action_row_get_subtitle:return", false],
    ["adw_alert_dialog_get_heading:return", false],
    ["adw_avatar_get_text:return", false],
    ["adw_message_dialog_get_heading:return", false],
    ["adw_preferences_group_get_description:return", false],
    ["adw_status_page_get_description:return", false],
    ["adw_tab_page_get_tooltip:return", false],
    /* These getters never return NULL before their object is disposed: the object creates the value when it is
     * created or first read and keeps one, or the getter builds a new one on each call. Under
     * `future.v3NullableGetters`, neither they nor their properties then read `null`.
     * https://github.com/gtkx-org/gtkx/issues/1985
     */
    ["adw_navigation_view_get_navigation_stack:return", false],
    ["adw_sidebar_get_sections:return", false],
    ["adw_spin_row_get_adjustment:return", false],
    ["adw_view_stack_get_pages:return", false],
    ["g_dbus_server_get_client_address:return", false],
    ["g_file_icon_get_file:return", false],
    ["gdk_clipboard_get_formats:return", false],
    ["gdk_surface_get_display:return", false],
    ["gtk_column_view_get_columns:return", false],
    ["gtk_icon_theme_get_icon_names:return", false],
    ["gtk_notebook_get_pages:return", false],
    ["gtk_range_get_adjustment:return", false],
    ["gtk_scrolled_window_get_hadjustment:return", false],
    ["gtk_scrolled_window_get_vadjustment:return", false],
    ["gtk_source_view_get_completion:return", false],
    ["gtk_spin_button_get_adjustment:return", false],
    ["gtk_stack_get_pages:return", false],
    ["gtk_text_buffer_get_tag_table:return", false],
    ["gtk_text_view_get_buffer:return", false],
    ["gtk_widget_get_css_classes:return", false],
    ["pango_font_family_get_name:return", false],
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
    /* TODO: Type these constructors as nullable, since they return NULL for input they cannot use or a service they
     * cannot reach, until their libraries annotate the returns as nullable. Remove each once every release of its
     * library that GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/2161
     */
    ["atspi_device_a11y_manager_try_new_full:return", true],
    ["gst_dsd_info_new_from_caps:return", true],
    ["gst_mpegts_section_new:return", true],
    ["gst_va_display_drm_new_from_path:return", true],
    ["gst_va_display_wrapped_new:return", true],
    ["gst_va_pool_new_with_config:return", true],
    ["poppler_structure_element_iter_new:return", true],
    ["up_client_new:return", true],
    ["webkit_web_view_session_state_new:return", true],
    /* TODO: Type the language as nullable, since HarfBuzz stores NULL for the default language tag, until HarfBuzz
     * annotates the output as nullable. Remove once every HarfBuzz release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/2107
     */
    ["hb_ot_tags_to_script_and_language:language", true],
    /* TODO: Type the object of a signal without an `object` attribute as nullable, until GTK annotates this parameter.
     * Remove once every GTK release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/2125
     */
    ["GtkBuilderScopeInterface.create_closure:object", true],
]);

/**
 * Construct properties, keyed `Namespace.Class:property`, whose constructor props take NULL where a write of the
 * property does not (`true`), or refuse it where a write takes it (`false`).
 */
const CONSTRUCT_NULLABILITY_OVERRIDES: ReadonlyMap<string, boolean> = new Map([
    /* A NULL state makes a GSimpleAction stateless. */
    ["Gio.SimpleAction:state", true],
    /* Constructing a text view builds its default buffer, and a NULL buffer given at construction drops it, so the
     * view's layout validates without a buffer: GTK 4 logs criticals and GTK 3 crashes. A NULL buffer written later
     * gets a new default buffer from GTKX's text view override (#725).
     */
    ["Gtk.TextView:buffer", false],
]);

export { CONSTRUCT_NULLABILITY_OVERRIDES, NULLABILITY_OVERRIDES };
