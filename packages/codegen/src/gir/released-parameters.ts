/**
 * The record parameters, keyed by `<C identifier>:<parameter>`, that a call leaves holding nothing it can reach, such
 * as a mapping it unmaps, so the record ends when the call returns. GIR describes such a call as taking the record
 * like any other.
 */
const RELEASED_PARAMETERS: ReadonlySet<string> = new Set([
    "gst_audio_buffer_unmap:buffer",
    "gst_buffer_unmap:info",
    "gst_map_info_clear:info",
    "gst_memory_unmap:info",
    "gst_rtcp_buffer_unmap:rtcp",
    "gst_rtp_buffer_unmap:rtp",
    "gst_sdp_media_uninit:media",
    "gst_video_frame_unmap:frame",
]);

/**
 * The caller-allocated records, keyed by `<C identifier>:<parameter>`, that a call fills only when it returns true, so
 * the record ends when the call returns false. GIR does not say which outputs a false return leaves unset.
 */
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

/**
 * The mini object parameters, keyed by `<C identifier>:<parameter>` or
 * `<class struct C type>.<virtual method>:<parameter>`, that a call takes over and needs the only reference to, so the
 * wrapper gives its own reference to the call and ends. GIR describes them like any other parameter a call takes
 * ownership of, for which the call gets a reference of its own.
 */
const HANDED_OVER_PARAMETERS: ReadonlySet<string> = new Set([
    /* A pool keeps a buffer for its next use only while nothing else references it. */
    "GstBufferPoolClass.release_buffer:buffer",
    "gst_buffer_pool_release_buffer:buffer",
    /* A table of contents writes to the entry it adds, so the entry must be writable. */
    "gst_toc_append_entry:entry",
    "gst_toc_entry_append_sub_entry:subentry",
]);

export { HANDED_OVER_PARAMETERS, RELEASED_ON_FAILURE_PARAMETERS, RELEASED_PARAMETERS };
