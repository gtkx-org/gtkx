/** The parameter that holds the length of an array, or the number of elements of an array whose size is fixed. */
type ArrayLength = string | number;

/**
 * The length of an array parameter, where GIR gives another or none, keyed by `<C identifier>:<array parameter>` or,
 * for a virtual method, `<class struct C type>.<virtual method>:<array parameter>`.
 */
const PARAMETER_ARRAY_LENGTH_OVERRIDES: Map<string, ArrayLength> = new Map<string, ArrayLength>([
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
    ["gst_av1_bit_writer_frame_header_obu:data", "size"],
    ["gst_av1_bit_writer_frame_header_obu_with_offsets:data", "size"],
    ["gst_av1_bit_writer_metadata_obu:data", "size"],
    ["gst_av1_bit_writer_sequence_header_obu:data", "size"],
    ["gst_av1_bit_writer_temporal_delimiter_obu:data", "size"],
    ["gst_egl_image_from_dmabuf_direct_target_with_dma_drm:fd", "n_planes"],
    ["gst_egl_image_from_dmabuf_direct_target_with_dma_drm:offset", "n_planes"],
    ["gst_h264_bit_writer_aud:data", "size"],
    ["gst_h264_bit_writer_filler:data", "size"],
    ["gst_h264_bit_writer_pps:data", "size"],
    ["gst_h264_bit_writer_sei:data", "size"],
    ["gst_h264_bit_writer_slice_hdr:data", "size"],
    ["gst_h264_bit_writer_sps:data", "size"],
    ["gst_jpeg_bit_writer_frame_header:data", "size"],
    ["gst_jpeg_bit_writer_huffman_table:data", "size"],
    ["gst_jpeg_bit_writer_quantization_table:data", "size"],
    ["gst_jpeg_bit_writer_restart_interval:data", "size"],
    ["gst_jpeg_bit_writer_scan_header:data", "size"],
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
    ["hb_ot_tags_from_script_and_language:language_tags", "language_count"],
    ["hb_ot_tags_from_script_and_language:script_tags", "script_count"],
    ["hb_ot_var_normalize_coords:design_coords", "coords_length"],
    ["hb_ot_var_normalize_coords:normalized_coords", "coords_length"],
    ["nm_utils_base64secret_decode:out_key", "required_key_len"],
    ["pango_ot_ruleset_maybe_add_features:features", "n_features"],
    ["poppler_path_new_from_array:points", "n_points"],
    ["soup_message_headers_set_ranges:ranges", "length"],
    ["VteTerminalClass.termprops_changed:props", "n_props"],
    /* GIR types these arrays as a pointer to one element. Their C declarations give their size, such as
     * `guint8 out_quant[64]` in gsth264parser.h.
     */
    ["gst_h264_quant_matrix_4x4_get_raster_from_zigzag:out_quant", 16],
    ["gst_h264_quant_matrix_4x4_get_raster_from_zigzag:quant", 16],
    ["gst_h264_quant_matrix_4x4_get_zigzag_from_raster:out_quant", 16],
    ["gst_h264_quant_matrix_4x4_get_zigzag_from_raster:quant", 16],
    ["gst_h264_quant_matrix_8x8_get_raster_from_zigzag:out_quant", 64],
    ["gst_h264_quant_matrix_8x8_get_raster_from_zigzag:quant", 64],
    ["gst_h264_quant_matrix_8x8_get_zigzag_from_raster:out_quant", 64],
    ["gst_h264_quant_matrix_8x8_get_zigzag_from_raster:quant", 64],
    ["gst_h265_quant_matrix_4x4_get_raster_from_uprightdiagonal:out_quant", 16],
    ["gst_h265_quant_matrix_4x4_get_raster_from_uprightdiagonal:quant", 16],
    ["gst_h265_quant_matrix_4x4_get_raster_from_zigzag:out_quant", 16],
    ["gst_h265_quant_matrix_4x4_get_raster_from_zigzag:quant", 16],
    ["gst_h265_quant_matrix_4x4_get_uprightdiagonal_from_raster:out_quant", 16],
    ["gst_h265_quant_matrix_4x4_get_uprightdiagonal_from_raster:quant", 16],
    ["gst_h265_quant_matrix_4x4_get_zigzag_from_raster:out_quant", 16],
    ["gst_h265_quant_matrix_4x4_get_zigzag_from_raster:quant", 16],
    ["gst_h265_quant_matrix_8x8_get_raster_from_uprightdiagonal:out_quant", 64],
    ["gst_h265_quant_matrix_8x8_get_raster_from_uprightdiagonal:quant", 64],
    ["gst_h265_quant_matrix_8x8_get_raster_from_zigzag:out_quant", 64],
    ["gst_h265_quant_matrix_8x8_get_raster_from_zigzag:quant", 64],
    ["gst_h265_quant_matrix_8x8_get_uprightdiagonal_from_raster:out_quant", 64],
    ["gst_h265_quant_matrix_8x8_get_uprightdiagonal_from_raster:quant", 64],
    ["gst_h265_quant_matrix_8x8_get_zigzag_from_raster:out_quant", 64],
    ["gst_h265_quant_matrix_8x8_get_zigzag_from_raster:quant", 64],
    ["gst_mpeg_video_quant_matrix_get_raster_from_zigzag:out_quant", 64],
    ["gst_mpeg_video_quant_matrix_get_raster_from_zigzag:quant", 64],
    ["gst_mpeg_video_quant_matrix_get_zigzag_from_raster:out_quant", 64],
    ["gst_mpeg_video_quant_matrix_get_zigzag_from_raster:quant", 64],
    /* GIR types this IPv6 address as a pointer to one byte. libnice's address.c copies 16 bytes from it. */
    ["nice_address_set_ipv6:addr_ipv6", 16],
    /* The GIR of GLib 2.84 types this array as a pointer to one integer. The callee writes the two descriptors of the
     * pipe to it.
     */
    ["g_unix_open_pipe:fds", 2],
    /* GIR types these binary SHA-256 checksums as a pointer to one byte. ostree-core.c reads or writes
     * OSTREE_SHA256_DIGEST_LEN (32) bytes through them, and ostree_repo_write_content_finish hands over the checksum
     * that ostree_repo_write_content annotates as `(array fixed-size=32)`.
     */
    ["ostree_checksum_inplace_to_bytes:buf", 32],
    ["ostree_cmp_checksum_bytes:a", 32],
    ["ostree_cmp_checksum_bytes:b", 32],
    ["ostree_repo_write_content_finish:out_csum", 32],
    /* GIR declares this array without its length. */
    ["g_io_channel_write_chars:buf", "count"],
    /* GIR declares these channel mappings without their length. codec-utils.c reads one entry for each channel. */
    ["gst_codec_utils_opus_create_caps:channel_mapping", "channels"],
    ["gst_codec_utils_opus_create_header:channel_mapping", "channels"],
    /* GIR types these arrays as a pointer to one element. Their C documentation names the parameter that holds their
     * length.
     */
    ["g_unichar_fully_decompose:result", "result_len"],
    ["hb_ot_var_normalize_variations:variations", "variations_length"],
    /* GIR types these arrays of strings as one string and leaves their length untied to them. */
    ["gst_hip_rtc_compile:options", "num_options"],
    ["tracker_sparql_connection_update_array_async:sparql", "sparql_length"],
]);

/**
 * The length of the array a function returns, where GIR types it as a pointer to one element, keyed by C identifier.
 */
const RETURN_ARRAY_LENGTH_OVERRIDES: Map<string, ArrayLength> = new Map<string, ArrayLength>([
    /* The C documentation of these functions says that they store the length of the array they return in this
     * output parameter.
     */
    ["g_ucs4_to_utf16", "items_written"],
    ["g_unicode_canonical_decomposition", "result_len"],
    ["g_utf16_to_ucs4", "items_written"],
    ["g_utf8_to_ucs4", "items_written"],
    ["g_utf8_to_ucs4_fast", "items_written"],
    ["g_utf8_to_utf16", "items_written"],
    ["gst_mpegts_section_packetize", "output_size"],
    ["hb_font_get_var_coords_design", "length"],
    ["hb_font_get_var_coords_normalized", "length"],
    /* colord's cd-math.c returns the matrix or vector itself, whose C declaration holds this many doubles. */
    ["cd_mat33_get_data", 9],
    ["cd_vec3_get_data", 3],
]);

export { type ArrayLength, PARAMETER_ARRAY_LENGTH_OVERRIDES, RETURN_ARRAY_LENGTH_OVERRIDES };
