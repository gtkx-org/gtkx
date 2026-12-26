import type { ParameterTransfer } from "./parameter.js";

/* The transfer of a return value, keyed by `<C identifier>` or `<class struct C type>.<virtual method>`. */
const RETURN_TRANSFER_OVERRIDES: Map<string, ParameterTransfer> = new Map([
    /* TODO: Keep borrowed ownership until GObject GIR acknowledges reset returns its input storage.
     * https://github.com/gtkx-org/gtkx/issues/757
     */
    ["g_value_reset", "none"],
    /* These functions return a GPtrArray without a free function, so its elements are the caller's to release.
     */
    ["as_get_default_categories_gi", "full"],
    ["atspi_table_cell_get_column_header_cells", "full"],
    ["atspi_table_cell_get_row_header_cells", "full"],
    ["gi_marshalling_tests_gptrarray_boxed_struct_full_return", "full"],
    ["gi_marshalling_tests_gptrarray_utf8_full_return", "full"],
    ["regress_test_garray_full_return", "full"],
    ["up_client_get_devices", "full"],
    /* This deprecated function returns an array it allocates with g_malloc, as gunidecomp.c shows, but its metadata
     * only lends it.
     */
    ["g_unicode_canonical_decomposition", "full"],
    /* TODO: Own the new animation these constructors return until libadwaita annotates them as transfer full.
     * Remove once every libadwaita release GTKX supports has the annotation.
     * https://github.com/gtkx-org/gtkx/issues/1370
     */
    ["adw_spring_animation_new", "full"],
    ["adw_timed_animation_new", "full"],
    /* These functions return a value that their object or their caller keeps, but their metadata transfers it.
     */
    ["adw_carousel_get_scroll_params", "none"],
    ["adw_entry_row_get_attributes", "none"],
    ["adw_flap_get_reveal_params", "none"],
    ["adw_leaflet_get_child_transition_params", "none"],
    ["gdk_rgba_print", "none"],
    ["gdk_texture_downloader_get_color_state", "none"],
    ["gtk_font_chooser_get_font_map", "none"],
    ["gtk_font_dialog_button_get_language", "none"],
    ["gtk_font_dialog_get_language", "none"],
    ["gtk_gesture_single_get_current_sequence", "none"],
    ["GtkFontChooserIface.get_font_map", "none"],
    /* gst_device_create_element expects the floating reference its documentation asks implementations for, which GIR
     * writes as transfer none.
     */
    ["GstDeviceClass.create_element", "floating"],
]);

const PARAMETER_TRANSFER_OVERRIDES: Map<string, ParameterTransfer> = new Map([
    /* These functions take the caller's reference along with the surface, as their documentation says, but their
     * metadata only lends it to them.
     */
    ["gdk_surface_destroy:surface", "full"],
    ["gdk_window_destroy:window", "full"],
    /* These functions transfer a GPtrArray without a free function, so its elements are the caller's to release.
     */
    ["gi_marshalling_tests_gptrarray_utf8_full_inout:parray_", "full"],
    ["gi_marshalling_tests_gptrarray_utf8_full_out:parray_", "full"],
    /* The caller provides these arrays and the callee only fills them, but their metadata transfers them.
     */
    ["gst_av1_bit_writer_frame_header_obu:data", "none"],
    ["gst_av1_bit_writer_frame_header_obu_with_offsets:data", "none"],
    ["gst_av1_bit_writer_metadata_obu:data", "none"],
    ["gst_av1_bit_writer_sequence_header_obu:data", "none"],
    ["gst_av1_bit_writer_temporal_delimiter_obu:data", "none"],
    ["gst_h264_bit_writer_aud:data", "none"],
    ["gst_h264_bit_writer_filler:data", "none"],
    ["gst_h264_bit_writer_pps:data", "none"],
    ["gst_h264_bit_writer_sei:data", "none"],
    ["gst_h264_bit_writer_slice_hdr:data", "none"],
    ["gst_h264_bit_writer_sps:data", "none"],
    ["gst_h264_quant_matrix_4x4_get_raster_from_zigzag:out_quant", "none"],
    ["gst_h264_quant_matrix_4x4_get_zigzag_from_raster:out_quant", "none"],
    ["gst_h264_quant_matrix_8x8_get_raster_from_zigzag:out_quant", "none"],
    ["gst_h264_quant_matrix_8x8_get_zigzag_from_raster:out_quant", "none"],
    ["gst_h265_quant_matrix_4x4_get_raster_from_uprightdiagonal:out_quant", "none"],
    ["gst_h265_quant_matrix_4x4_get_raster_from_zigzag:out_quant", "none"],
    ["gst_h265_quant_matrix_4x4_get_uprightdiagonal_from_raster:out_quant", "none"],
    ["gst_h265_quant_matrix_4x4_get_zigzag_from_raster:out_quant", "none"],
    ["gst_h265_quant_matrix_8x8_get_raster_from_uprightdiagonal:out_quant", "none"],
    ["gst_h265_quant_matrix_8x8_get_raster_from_zigzag:out_quant", "none"],
    ["gst_h265_quant_matrix_8x8_get_uprightdiagonal_from_raster:out_quant", "none"],
    ["gst_h265_quant_matrix_8x8_get_zigzag_from_raster:out_quant", "none"],
    ["gst_mpeg_video_quant_matrix_get_raster_from_zigzag:out_quant", "none"],
    ["gst_mpeg_video_quant_matrix_get_zigzag_from_raster:out_quant", "none"],
    ["gst_jpeg_bit_writer_frame_header:data", "none"],
    ["gst_jpeg_bit_writer_huffman_table:data", "none"],
    ["gst_jpeg_bit_writer_quantization_table:data", "none"],
    ["gst_jpeg_bit_writer_restart_interval:data", "none"],
    ["gst_jpeg_bit_writer_scan_header:data", "none"],
    ["gst_jpeg_bit_writer_segment_with_data:data", "none"],
    ["hb_buffer_serialize:buf", "none"],
    ["hb_buffer_serialize_glyphs:buf", "none"],
    ["hb_buffer_serialize_unicode:buf", "none"],
    ["hb_feature_to_string:buf", "none"],
    ["hb_font_get_glyph_name:name", "none"],
    ["hb_font_glyph_to_string:s", "none"],
    ["hb_ot_tags_from_script_and_language:language_tags", "none"],
    ["hb_ot_tags_from_script_and_language:script_tags", "none"],
    ["hb_ot_var_normalize_coords:normalized_coords", "none"],
    ["hb_ot_var_normalize_variations:coords", "none"],
    ["nm_utils_base64secret_decode:out_key", "none"],
    /* The callee initializes each value in these arrays, which the caller must unset, but their metadata only lends
     * them.
     */
    ["g_object_getv:values", "full"],
    ["gst_control_binding_get_g_value_array:values", "full"],
    ["gst_object_get_g_value_array:values", "full"],
    /* This constructor copies the array and takes each element, but its metadata transfers the array too.
     */
    ["gdk_content_provider_new_union:providers", "elements"],
    /* This deprecated setter takes ownership of the string, as g_value_take_string does, but its metadata only lends
     * it.
     */
    ["g_value_set_string_take_ownership:v_string", "full"],
    /* These take ownership of the new value, as the other GStreamer take functions do, but their metadata only lends
     * it.
     */
    ["gst_mini_object_take:newdata", "full"],
    ["gst_rtcp_buffer_new_take_data:data", "full"],
    /* gst_buffer_foreach_meta lends the callback each meta its buffer keeps, and frees the one the callback clears
     * itself, but its metadata transfers the meta.
     */
    ["GstBufferForeachMetaFunc:meta", "none"],
    /* Unregistering frees the registration handle, but its metadata only lends it.
     */
    ["polkit_agent_listener_unregister:registration_handle", "full"],
    /* WirePlumber keeps the factory name for the life of the process without copying it. A transferred copy,
     * which neither side frees, is a string that lives that long.
     */
    ["wp_si_factory_new_simple:factory_name", "full"],
    /* The callee stores a new value through these pointers, which GIR leaves without a direction, and the caller
     * frees it.
     */
    ["xdp_portal_dynamic_launcher_get_icon:out_icon_format", "full"],
    ["GstTagDemuxClass.parse_tag:tags", "full"],
]);

export { PARAMETER_TRANSFER_OVERRIDES, RETURN_TRANSFER_OVERRIDES };
