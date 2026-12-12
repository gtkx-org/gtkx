import type { GirParameter } from "./parameter.js";

/** A direction that replaces the one GIR declares, with whether the caller provides the storage the callee fills. */
type DirectionOverride = GirParameter["direction"] | "out caller-allocates" | "in caller-allocates";

/**
 * Directions that replace the ones GIR declares, keyed by `<C identifier>:<parameter>` or, for a virtual method,
 * `<class struct C type>.<virtual method>:<parameter>`. `out caller-allocates` marks a record the callee fills in
 * storage the caller provides, as the GIR annotation of the same name does, and `in caller-allocates` marks an array
 * the caller passes in whose records are that storage, which the callee fills in place.
 */
const PARAMETER_DIRECTION_OVERRIDES: Map<string, DirectionOverride> = new Map([
    /* The caller initializes this GValue to select the requested type, but Gdk metadata describes it as a
     * fresh output.
     */
    ["gdk_content_provider_get_value:value", "inout"],
    /* GStreamer metadata describes these records as fresh outputs, but the callee adds to a record the caller has
     * initialized.
     */
    ["gst_sdp_media_add_media_from_structure:media", "inout"],
    ["gst_sdp_media_set_media_from_caps:media", "inout"],
    /* GIR leaves these records without a direction. The callee fills the record the caller provides. */
    ["gst_rtcp_buffer_add_packet:packet", "out caller-allocates"],
    ["gst_rtcp_buffer_get_first_packet:packet", "out caller-allocates"],
    ["gst_rtcp_buffer_map:rtcp", "out caller-allocates"],
    /* GIR leaves these pointers to one value without a direction. The callee only writes through them. */
    ["cd_spectrum_get_wavelength_cal:c1", "out"],
    ["cd_spectrum_get_wavelength_cal:c2", "out"],
    ["cd_spectrum_get_wavelength_cal:c3", "out"],
    ["flatpak_installation_update_appstream_full_sync:out_changed", "out"],
    ["flatpak_installation_update_appstream_sync:out_changed", "out"],
    ["g_io_channel_read_line_string:terminator_pos", "out"],
    ["gnome_bg_get_image_size:height", "out"],
    ["gnome_bg_get_image_size:width", "out"],
    ["gst_rtcp_packet_sdes_copy_entry:type", "out"],
    ["gst_rtcp_packet_sdes_get_entry:type", "out"],
    ["gst_rtcp_packet_xr_get_dlrr_block:delay", "out"],
    ["gst_rtcp_packet_xr_get_dlrr_block:last_rr", "out"],
    ["gst_rtcp_packet_xr_get_dlrr_block:ssrc", "out"],
    ["gst_rtcp_packet_xr_get_prt_by_seq:receipt_time", "out"],
    ["gst_rtcp_packet_xr_get_prt_info:begin_seq", "out"],
    ["gst_rtcp_packet_xr_get_prt_info:end_seq", "out"],
    ["gst_rtcp_packet_xr_get_prt_info:ssrc", "out"],
    ["gst_rtcp_packet_xr_get_prt_info:thinning", "out"],
    ["gst_rtcp_packet_xr_get_rle_info:begin_seq", "out"],
    ["gst_rtcp_packet_xr_get_rle_info:chunk_count", "out"],
    ["gst_rtcp_packet_xr_get_rle_info:end_seq", "out"],
    ["gst_rtcp_packet_xr_get_rle_info:ssrc", "out"],
    ["gst_rtcp_packet_xr_get_rle_info:thinning", "out"],
    ["gst_rtcp_packet_xr_get_rle_nth_chunk:chunk", "out"],
    ["gst_rtcp_packet_xr_get_rrt:timestamp", "out"],
    ["gst_rtcp_packet_xr_get_summary_info:begin_seq", "out"],
    ["gst_rtcp_packet_xr_get_summary_info:end_seq", "out"],
    ["gst_rtcp_packet_xr_get_summary_info:ssrc", "out"],
    ["gst_rtcp_packet_xr_get_summary_jitter:dev_jitter", "out"],
    ["gst_rtcp_packet_xr_get_summary_jitter:max_jitter", "out"],
    ["gst_rtcp_packet_xr_get_summary_jitter:mean_jitter", "out"],
    ["gst_rtcp_packet_xr_get_summary_jitter:min_jitter", "out"],
    ["gst_rtcp_packet_xr_get_summary_pkt:dup_packets", "out"],
    ["gst_rtcp_packet_xr_get_summary_pkt:lost_packets", "out"],
    ["gst_rtcp_packet_xr_get_summary_ttl:dev_ttl", "out"],
    ["gst_rtcp_packet_xr_get_summary_ttl:is_ipv4", "out"],
    ["gst_rtcp_packet_xr_get_summary_ttl:max_ttl", "out"],
    ["gst_rtcp_packet_xr_get_summary_ttl:mean_ttl", "out"],
    ["gst_rtcp_packet_xr_get_summary_ttl:min_ttl", "out"],
    ["gst_rtcp_packet_xr_get_voip_burst_metrics:burst_density", "out"],
    ["gst_rtcp_packet_xr_get_voip_burst_metrics:burst_duration", "out"],
    ["gst_rtcp_packet_xr_get_voip_burst_metrics:gap_density", "out"],
    ["gst_rtcp_packet_xr_get_voip_burst_metrics:gap_duration", "out"],
    ["gst_rtcp_packet_xr_get_voip_configuration_params:gmin", "out"],
    ["gst_rtcp_packet_xr_get_voip_configuration_params:rx_config", "out"],
    ["gst_rtcp_packet_xr_get_voip_delay_metrics:end_system_delay", "out"],
    ["gst_rtcp_packet_xr_get_voip_delay_metrics:roundtrip_delay", "out"],
    ["gst_rtcp_packet_xr_get_voip_jitter_buffer_params:jb_abs_max", "out"],
    ["gst_rtcp_packet_xr_get_voip_jitter_buffer_params:jb_maximum", "out"],
    ["gst_rtcp_packet_xr_get_voip_jitter_buffer_params:jb_nominal", "out"],
    ["gst_rtcp_packet_xr_get_voip_metrics_ssrc:ssrc", "out"],
    ["gst_rtcp_packet_xr_get_voip_packet_metrics:discard_rate", "out"],
    ["gst_rtcp_packet_xr_get_voip_packet_metrics:loss_rate", "out"],
    ["gst_rtcp_packet_xr_get_voip_quality_metrics:ext_r_factor", "out"],
    ["gst_rtcp_packet_xr_get_voip_quality_metrics:mos_cq", "out"],
    ["gst_rtcp_packet_xr_get_voip_quality_metrics:mos_lq", "out"],
    ["gst_rtcp_packet_xr_get_voip_quality_metrics:r_factor", "out"],
    ["gst_rtcp_packet_xr_get_voip_signal_metrics:gmin", "out"],
    ["gst_rtcp_packet_xr_get_voip_signal_metrics:noise_level", "out"],
    ["gst_rtcp_packet_xr_get_voip_signal_metrics:rerl", "out"],
    ["gst_rtcp_packet_xr_get_voip_signal_metrics:signal_level", "out"],
    ["gtk_source_view_get_mark_attributes:priority", "out"],
    ["hb_ot_layout_script_find_language:language_index", "out"],
    ["hb_ot_var_find_axis:axis_index", "out"],
    ["nm_setting_802_1x_set_ca_cert:out_format", "out"],
    ["nm_setting_802_1x_set_client_cert:out_format", "out"],
    ["nm_setting_802_1x_set_phase2_ca_cert:out_format", "out"],
    ["nm_setting_802_1x_set_phase2_client_cert:out_format", "out"],
    ["nm_setting_802_1x_set_phase2_private_key:out_format", "out"],
    ["nm_setting_802_1x_set_private_key:out_format", "out"],
    ["nm_setting_get_secret_flags:out_flags", "out"],
    ["nm_wireguard_peer_get_allowed_ip:out_is_valid", "out"],
    ["poppler_annot_get_border_width:width", "out"],
    ["poppler_date_parse:timet", "out"],
    ["poppler_movie_get_aspect:height", "out"],
    ["poppler_movie_get_aspect:width", "out"],
    ["vte_event_context_get_coordinates:x", "out"],
    ["vte_event_context_get_coordinates:y", "out"],
    ["vte_uuid_free_to_string:len", "out"],
    ["xdp_portal_dynamic_launcher_get_icon:out_icon_format", "out"],
    ["xdp_portal_dynamic_launcher_get_icon:out_icon_size", "out"],
    ["GdkPixbufAnimationClass.get_size:height", "out"],
    ["GdkPixbufAnimationClass.get_size:width", "out"],
    ["GstBaseParseClass.convert:dest_value", "out"],
    ["GstTagDemuxClass.identify_tag:tag_size", "out"],
    ["GstTagDemuxClass.parse_tag:tags", "out"],
    ["GtkWidgetClass.compute_expand:hexpand_p", "out"],
    ["GtkWidgetClass.compute_expand:vexpand_p", "out"],
    /* GIR leaves these records without a direction. The implementation fills the record the caller provides. */
    ["GstVideoAggregatorClass.find_best_format:best_info", "out caller-allocates"],
    ["GstVideoAggregatorConvertPadClass.create_conversion_info:conversion_info", "out caller-allocates"],
    ["GtkAccessibleTextInterface.get_extents:extents", "out caller-allocates"],
    ["GtkRangeClass.get_range_border:border_", "out caller-allocates"],
    /* GIR leaves this pointer without a direction. The callee reads the handler id and clears it. */
    ["g_clear_signal_handler:handler_id_ptr", "inout"],
    /* GIR leaves these pointers to one value without a direction. The callee reads the value and may replace it. */
    ["pseudo_tcp_socket_get_next_clock:timeout", "inout"],
    ["GstTagDemuxClass.parse_tag:tag_size", "inout"],
    /* GIR leaves these records without a direction. The implementation reads the record and updates it in place. */
    ["GstAudioRingBufferClass.acquire:spec", "inout"],
    ["GstAudioSinkClass.prepare:spec", "inout"],
    ["GstAudioSrcClass.prepare:spec", "inout"],
    ["GstBaseParseClass.handle_frame:frame", "inout"],
    ["GstBaseParseClass.pre_push_frame:frame", "inout"],
    ["GstBaseSrcClass.do_seek:segment", "inout"],
    ["GstBaseSrcClass.prepare_seek_segment:segment", "inout"],
    ["GtkTreeModelIface.iter_next:iter", "inout"],
    ["GtkTreeModelIface.iter_previous:iter", "inout"],
    /* GIR leaves these arrays without a direction. The implementation sets the received or sent byte count, and the
     * flags of a received message, in each record.
     */
    ["GDatagramBasedInterface.receive_messages:messages", "in caller-allocates"],
    ["GDatagramBasedInterface.send_messages:messages", "in caller-allocates"],
]);

export { type DirectionOverride, PARAMETER_DIRECTION_OVERRIDES };
