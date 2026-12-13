/**
 * The parameter that holds the length of an array parameter, where GIR names another or none, keyed by
 * `<C identifier>:<array parameter>` or, for a virtual method, `<class struct C type>.<virtual method>:<array parameter>`.
 */
const PARAMETER_ARRAY_LENGTH_OVERRIDES: Map<string, string> = new Map([
    /* TODO: Size the old PIN by its own length, as the synchronous gck_session_set_pin does, until Gck stops
     * annotating it with the new PIN's length. Remove once every Gck release GTKX supports carries the fix.
     * https://github.com/gtkx-org/gtkx/issues/1596
     */
    ["gck_session_set_pin_async:old_pin", "n_old_pin"],
    /* GIR types these arrays as a pointer to one element and leaves their length untied to them. */
    ["ch_device_write_command:buffer_in", "buffer_in_len"],
    ["ch_device_write_command:buffer_out", "buffer_out_len"],
    ["g_hmac_new:key", "key_len"],
    ["g_hmac_update:data", "length"],
    ["g_rand_new_with_seed_array:seed", "seed_length"],
    ["g_rand_set_seed_array:seed", "seed_length"],
    ["g_test_log_buffer_push:bytes", "n_bytes"],
    ["gck_attribute_new:value", "length"],
    ["gnome_rr_crtc_get_gamma:blue", "size"],
    ["gnome_rr_crtc_get_gamma:green", "size"],
    ["gnome_rr_crtc_get_gamma:red", "size"],
    ["gnome_rr_crtc_set_gamma:blue", "size"],
    ["gnome_rr_crtc_set_gamma:green", "size"],
    ["gnome_rr_crtc_set_gamma:red", "size"],
    ["GSettingsClass.change_event:keys", "n_keys"],
    ["gst_egl_image_from_dmabuf_direct_target_with_dma_drm:fd", "n_planes"],
    ["gst_egl_image_from_dmabuf_direct_target_with_dma_drm:offset", "n_planes"],
    ["gst_jpeg_bit_writer_segment_with_data:data", "size"],
    ["gst_jpeg_bit_writer_segment_with_data:seg_data", "seg_size"],
    ["gst_mpeg4_parse_group_of_vop:data", "size"],
    ["gst_mpeg4_parse_video_object_layer:data", "size"],
    ["gst_mpeg4_parse_video_object_plane:data", "size"],
    ["gst_mpeg4_parse_video_packet_header:data", "size"],
    ["gst_mpeg4_parse_video_plane_short_header:data", "size"],
    ["gst_mpeg4_parse_visual_object:data", "size"],
    ["gst_mpeg4_parse_visual_object_sequence:data", "size"],
    ["gst_mpegts_parse_descriptors:buffer", "buf_len"],
    ["gst_vc1_parse_entry_point_header:data", "size"],
    ["gst_vc1_parse_field_header:data", "size"],
    ["gst_vc1_parse_frame_header:data", "size"],
    ["gst_vc1_parse_frame_layer:data", "size"],
    ["gst_vc1_parse_sequence_header:data", "size"],
    ["gst_vc1_parse_sequence_header_struct_a:data", "size"],
    ["gst_vc1_parse_sequence_header_struct_b:data", "size"],
    ["gst_vc1_parse_sequence_header_struct_c:data", "size"],
    ["gst_vc1_parse_sequence_layer:data", "size"],
    ["gst_vc1_parse_slice_header:data", "size"],
    ["gst_vp8_parser_parse_frame_header:data", "size"],
    ["gst_vp9_parser_parse_frame_header:data", "size"],
    ["gst_vp9_parser_parse_superframe_info:data", "size"],
    ["gst_vp9_stateful_parser_parse_compressed_frame_header:data", "size"],
    ["gst_vp9_stateful_parser_parse_uncompressed_frame_header:data", "size"],
    ["hb_ot_layout_lookup_would_substitute:glyphs", "glyphs_length"],
    ["hb_ot_layout_script_select_language2:language_tags", "language_count"],
    ["hb_ot_layout_script_select_language:language_tags", "language_count"],
    ["hb_ot_layout_table_find_feature_variations:coords", "num_coords"],
    ["hb_ot_layout_table_select_script:script_tags", "script_count"],
    ["hb_ot_var_normalize_coords:design_coords", "coords_length"],
    ["hb_ot_var_normalize_coords:normalized_coords", "coords_length"],
    ["pango_ot_ruleset_maybe_add_features:features", "n_features"],
    ["poppler_path_new_from_array:points", "n_points"],
    ["soup_message_headers_set_ranges:ranges", "length"],
    ["VteTerminalClass.termprops_changed:props", "n_props"],
    /* GIR declares this array without its length. */
    ["g_io_channel_write_chars:buf", "count"],
    /* GIR types these arrays of strings as one string and leaves their length untied to them. */
    ["gst_hip_rtc_compile:options", "num_options"],
    ["tracker_sparql_connection_update_array_async:sparql", "sparql_length"],
]);

export { PARAMETER_ARRAY_LENGTH_OVERRIDES };
