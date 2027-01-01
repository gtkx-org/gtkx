const RELEASED_PARAMETERS: ReadonlySet<string> = new Set([
    "gst_audio_buffer_unmap:buffer",
    "gst_buffer_unmap:info",
    "gst_map_info_clear:info",
    "gst_memory_unmap:info",
    "gst_rtcp_buffer_unmap:rtcp",
    "gst_rtp_buffer_unmap:rtp",
    "gst_sdp_media_uninit:media",
    "gst_sdp_message_uninit:msg",
    "gst_video_frame_unmap:frame",
]);

const RELEASED_ON_FAILURE_PARAMETERS: ReadonlySet<string> = new Set([
    "gst_audio_buffer_map:buffer",
    "gst_buffer_map:info",
    "gst_buffer_map_range:info",
    "gst_memory_map:info",
    "gst_rtcp_buffer_add_packet:packet",
    "gst_rtcp_buffer_get_first_packet:packet",
    "gst_rtp_buffer_map:rtp",
    "gst_video_frame_map:frame",
    "gst_video_frame_map_id:frame",
]);

const HANDED_OVER_PARAMETERS: ReadonlySet<string> = new Set([
    "GstBufferPoolClass.release_buffer:buffer",
    "gst_buffer_pool_release_buffer:buffer",
    "gst_toc_append_entry:entry",
    "gst_toc_entry_append_sub_entry:subentry",
]);

export { HANDED_OVER_PARAMETERS, RELEASED_ON_FAILURE_PARAMETERS, RELEASED_PARAMETERS };
