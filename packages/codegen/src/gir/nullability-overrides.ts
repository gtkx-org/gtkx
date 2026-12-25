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
    /* TODO: Accept NULL, which restores the default word characters, until VTE annotates this parameter as nullable.
     * Remove once every VTE release GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/2289
     * https://github.com/gtkx-org/gtkx/issues/2921
     */
    ["vte_terminal_set_word_char_exceptions:exceptions", true],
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
    /* Neither do these for an object as its library creates it: the object gets the value then, creates it when it is
     * first read, or refuses or replaces NULL for it, or the getter returns an empty array. GTK annotates only
     * `gtk_font_dialog_button_get_font_desc` nullable.
     * https://github.com/gtkx-org/gtkx/issues/2238
     */
    ["adw_application_window_get_dialogs:return", false],
    ["adw_leaflet_get_pages:return", false],
    ["adw_sidebar_get_items:return", false],
    ["adw_sidebar_section_get_items:return", false],
    ["adw_squeezer_get_pages:return", false],
    ["adw_style_manager_get_accent_color_rgba:return", false],
    ["adw_tab_page_get_child:return", false],
    ["adw_tab_view_get_pages:return", false],
    ["adw_toggle_group_get_toggles:return", false],
    ["adw_window_get_dialogs:return", false],
    ["g_filter_input_stream_get_base_stream:return", false],
    ["g_filter_output_stream_get_base_stream:return", false],
    ["g_inet_socket_address_get_address:return", false],
    ["g_io_stream_get_input_stream:return", false],
    ["g_io_stream_get_output_stream:return", false],
    ["g_socket_connection_get_socket:return", false],
    ["gtk_assistant_get_pages:return", false],
    ["gtk_assistant_page_get_child:return", false],
    ["gtk_calendar_get_date:return", false],
    ["gtk_color_dialog_button_get_rgba:return", false],
    ["gtk_entry_get_buffer:return", false],
    ["gtk_font_dialog_button_get_font_desc:return", false],
    ["gtk_notebook_page_get_child:return", false],
    ["gtk_source_file_saver_get_encoding:return", false],
    ["gtk_string_object_get_string:return", false],
    ["gtk_text_get_buffer:return", false],
    ["jsc_class_get_name:return", false],
    ["jsc_context_get_virtual_machine:return", false],
    ["jsc_value_get_context:return", false],
    ["nm_active_connection_get_devices:return", false],
    ["nm_client_get_active_connections:return", false],
    ["nm_client_get_all_devices:return", false],
    ["nm_client_get_checkpoints:return", false],
    ["nm_client_get_connections:return", false],
    ["nm_client_get_devices:return", false],
    ["nm_device_get_available_connections:return", false],
    ["nm_device_get_ports:return", false],
    ["nm_device_wifi_get_access_points:return", false],
    ["nm_device_wifi_p2p_get_peers:return", false],
    ["udisks_client_get_object_manager:return", false],
    /* The documentation of these results mentions NULL, but describes something else, such as a NULL argument, or a
     * NULL that no valid call gets.
     * https://github.com/gtkx-org/gtkx/issues/2812
     */
    ["AtkTextIface.get_bounded_ranges:return", false],
    ["atk_text_get_bounded_ranges:return", false],
    ["g_file_attribute_info_list_ref:return", false],
    ["g_file_attribute_matcher_to_string:return", false],
    ["g_file_icon_new:return", false],
    ["g_io_module_new:return", false],
    ["g_quark_from_static_string:return", false],
    ["g_quark_from_string:return", false],
    ["g_quark_try_string:return", false],
    ["gst_collect_pads_new:return", false],
    ["gst_cuda_stream_get_handle:return", false],
    ["gst_pad_peer_query_caps:return", false],
    ["gst_uri_copy:return", false],
    ["gvir_connection_get_stream:return", false],
    ["mks_screen_attributes_copy:return", false],
    ["ostree_kernel_args_to_string:return", false],
    ["ostree_kernel_args_to_strv:return", false],
    ["pango_gravity_get_for_matrix:return", false],
    ["pango_ot_tag_from_language:return", false],
    ["poppler_annot_callout_line_copy:return", false],
    ["poppler_annot_callout_line_new:return", false],
    ["pseudo_tcp_socket_new:return", false],
    /* GIR leaves this pointer without a direction and marks it nullable because the caller may pass NULL. The callee
     * stores a string through it that is never NULL.
     */
    ["xdp_portal_dynamic_launcher_get_icon:out_icon_format", false],
    /* These calls set their output even when they return FALSE. */
    ["g_get_charset:charset", false],
    ["g_get_console_charset:charset", false],
    ["g_regex_match:match_info", false],
    ["g_regex_match_all:match_info", false],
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
 * What a handler receives or returns that can be NULL, keyed as in {@link NULLABILITY_OVERRIDES}. The types include
 * `null` only under `future.v3ExactHandlerTypes`.
 *
 * TODO: Remove each once every GLib release that GTKX supports carries the annotation.
 * https://github.com/gtkx-org/gtkx/issues/3180
 */
const V3_NULLABLE_HANDLER_VALUES: ReadonlySet<string> = new Set([
    /* The connection is NULL when none could be made or the one the name is on has closed. */
    "GBusNameLostCallback:connection",
    "GBusNameVanishedCallback:connection",
    /* NULL answers the read with an error. */
    "GDBusInterfaceGetPropertyFunc:return",
]);

/**
 * Results that can be NULL where neither GIR nor the documentation of the result tells codegen so: return values and
 * parameters, keyed as in {@link NULLABILITY_OVERRIDES}. They include `null` only under `future.v3NullableReturns`.
 *
 * TODO: Remove each once every release of its library that GTKX supports carries the annotation.
 * https://github.com/gtkx-org/gtkx/issues/2812
 */
const V3_NULLABLE_RESULTS: ReadonlySet<string> = new Set([
    /* Only the description of the function says when the result is NULL, or nothing does. */
    "GAppInfoIface.get_supported_types:return",
    "GSettingsBackendClass.read:return",
    "GSettingsBackendClass.read_user_value:return",
    "GdkPixbufAnimationClass.get_static_image:return",
    "GstNonstreamAudioDecoderClass.get_main_tags:return",
    "GstNonstreamAudioDecoderClass.get_subsong_tags:return",
    "GstRTPBaseDepayloadClass.process:return",
    "GstRTPBaseDepayloadClass.process_rtp_packet:return",
    "GstVideoAggregatorClass.update_caps:return",
    "NMVpnEditorPluginInterface.get_suggested_filename:return",
    "OstreeRepoImportArchiveTranslatePathname:return",
    "act_user_get_object_path:return",
    "act_user_get_primary_session_id:return",
    "as_validator_issue_get_explanation:return",
    "atk_object_peek_parent:return",
    "atk_state_set_and_sets:return",
    "atk_state_set_xor_sets:return",
    "flatpak_installation_get_display_name:return",
    "g_app_info_get_supported_types:return",
    "gcr_secret_exchange_get_secret:return",
    "gdk_event_get_event_sequence:return",
    "gdk_pixbuf_animation_get_static_image:return",
    "nm_setting_ip_config_get_dns_option:return",
    "nm_setting_ip_config_get_dns_search:return",
    "nm_setting_match_get_driver:return",
    "nm_setting_match_get_interface_name:return",
    "nm_setting_match_get_kernel_command_line:return",
    "nm_setting_match_get_path:return",
    "nm_setting_wired_get_mac_blacklist_item:return",
    "nm_setting_wireless_get_mac_blacklist_item:return",
    "poppler_document_get_page_by_label:return",
    "poppler_index_iter_get_child:return",
    "poppler_index_iter_new:return",
    "poppler_layers_iter_new:return",
    "poppler_structure_element_iter_get_child:return",
    "xdp_session_get_streams:return",
    /* These throw, and also return NULL without an error when they find nothing or the user cancels. */
    "as_metadata_component_to_metainfo:return",
    "as_metadata_components_to_catalog:return",
    "g_tls_database_lookup_certificate_for_handle_finish:return",
    "g_tls_database_lookup_certificate_issuer:return",
    "g_tls_database_lookup_certificate_issuer_finish:return",
    "gck_modules_token_for_uri:return",
    "gcr_prompt_password:return",
    "gcr_prompt_password_finish:return",
    "gcr_prompt_password_run:return",
    "mm_modem_location_get_3gpp_finish:return",
    "mm_modem_location_get_3gpp_sync:return",
    "mm_modem_location_get_cdma_bs_finish:return",
    "mm_modem_location_get_cdma_bs_sync:return",
    "mm_modem_location_get_gps_nmea_finish:return",
    "mm_modem_location_get_gps_nmea_sync:return",
    "mm_modem_location_get_gps_raw_finish:return",
    "mm_modem_location_get_gps_raw_sync:return",
    "secret_password_lookup_finish:return",
    "secret_password_lookupv_sync:return",
    "secret_prompt_perform_finish:return",
    "secret_prompt_perform_sync:return",
    "secret_prompt_run:return",
    "secret_service_lookup_finish:return",
    "secret_service_lookup_sync:return",
    "secret_service_prompt_finish:return",
    "secret_service_prompt_sync:return",
    "shumate_file_cache_get_tile_finish:return",
    /* These return NULL for a component, property or time that lacks the value, which libical does not document.
     * https://github.com/gtkx-org/gtkx/issues/2297
     * https://github.com/gtkx-org/gtkx/issues/2922
     */
    "i_cal_comp_iter_deref:return",
    "i_cal_comp_iter_next:return",
    "i_cal_comp_iter_prior:return",
    "i_cal_component_get_comment:return",
    "i_cal_component_get_current_component:return",
    "i_cal_component_get_current_property:return",
    "i_cal_component_get_description:return",
    "i_cal_component_get_first_real_component:return",
    "i_cal_component_get_location:return",
    "i_cal_component_get_relcalid:return",
    "i_cal_component_get_summary:return",
    "i_cal_component_get_uid:return",
    "i_cal_parser_parse_string:return",
    "i_cal_property_get_acceptresponse:return",
    "i_cal_property_get_allowconflict:return",
    "i_cal_property_get_attach:return",
    "i_cal_property_get_attendee:return",
    "i_cal_property_get_calid:return",
    "i_cal_property_get_calmaster:return",
    "i_cal_property_get_calscale:return",
    "i_cal_property_get_capversion:return",
    "i_cal_property_get_carid:return",
    "i_cal_property_get_categories:return",
    "i_cal_property_get_color:return",
    "i_cal_property_get_comment:return",
    "i_cal_property_get_components:return",
    "i_cal_property_get_contact:return",
    "i_cal_property_get_csid:return",
    "i_cal_property_get_decreed:return",
    "i_cal_property_get_defaultcharset:return",
    "i_cal_property_get_defaultlocale:return",
    "i_cal_property_get_defaulttzid:return",
    "i_cal_property_get_defaultvcars:return",
    "i_cal_property_get_deny:return",
    "i_cal_property_get_description:return",
    "i_cal_property_get_first_parameter:return",
    "i_cal_property_get_grant:return",
    "i_cal_property_get_itipversion:return",
    "i_cal_property_get_location:return",
    "i_cal_property_get_multipart:return",
    "i_cal_property_get_name:return",
    "i_cal_property_get_next_parameter:return",
    "i_cal_property_get_organizer:return",
    "i_cal_property_get_owner:return",
    "i_cal_property_get_parameter_as_string:return",
    "i_cal_property_get_permission:return",
    "i_cal_property_get_pollproperties:return",
    "i_cal_property_get_prodid:return",
    "i_cal_property_get_query:return",
    "i_cal_property_get_queryid:return",
    "i_cal_property_get_queryname:return",
    "i_cal_property_get_recuraccepted:return",
    "i_cal_property_get_recurexpand:return",
    "i_cal_property_get_recurlimit:return",
    "i_cal_property_get_relatedto:return",
    "i_cal_property_get_relcalid:return",
    "i_cal_property_get_replyurl:return",
    "i_cal_property_get_resources:return",
    "i_cal_property_get_restriction:return",
    "i_cal_property_get_scope:return",
    "i_cal_property_get_storesexpanded:return",
    "i_cal_property_get_summary:return",
    "i_cal_property_get_target:return",
    "i_cal_property_get_tzid:return",
    "i_cal_property_get_tzidaliasof:return",
    "i_cal_property_get_tzname:return",
    "i_cal_property_get_tzurl:return",
    "i_cal_property_get_uid:return",
    "i_cal_property_get_url:return",
    "i_cal_property_get_value:return",
    "i_cal_property_get_value_as_string:return",
    "i_cal_property_get_version:return",
    "i_cal_property_get_voter:return",
    "i_cal_property_get_x:return",
    "i_cal_property_get_xlicclustercount:return",
    "i_cal_property_get_xlicerror:return",
    "i_cal_property_get_xlicmimecharset:return",
    "i_cal_property_get_xlicmimecid:return",
    "i_cal_property_get_xlicmimecontenttype:return",
    "i_cal_property_get_xlicmimeencoding:return",
    "i_cal_property_get_xlicmimefilename:return",
    "i_cal_property_get_xlicmimeoptinfo:return",
    "i_cal_reqstat_get_debug:return",
    "i_cal_time_get_timezone:return",
    "i_cal_timezone_get_builtin_timezone_from_offset:return",
    "i_cal_timezone_get_builtin_timezone_from_tzid:return",
    "i_cal_timezone_get_component:return",
    "i_cal_timezone_get_display_name:return",
    "i_cal_timezone_get_location_from_vtimezone:return",
    "i_cal_timezone_get_tznames_from_vtimezone:return",
    /* These outputs stay NULL for a page that was not loaded over HTTPS and for code without a syntax error.
     * https://github.com/gtkx-org/gtkx/issues/2294
     */
    "jsc_context_check_syntax:exception",
    "webkit_web_view_get_tls_info:certificate",
    /* The pointer left the link. VTE's comment annotates both parameters in a place the scanner does not read, which
     * also loses their names.
     * https://github.com/gtkx-org/gtkx/issues/2289
     * https://github.com/gtkx-org/gtkx/issues/2921
     */
    "VteTerminal::hyperlink-hover-uri-changed:object",
    "VteTerminal::hyperlink-hover-uri-changed:p0",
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

export { CONSTRUCT_NULLABILITY_OVERRIDES, NULLABILITY_OVERRIDES, V3_NULLABLE_HANDLER_VALUES, V3_NULLABLE_RESULTS };
