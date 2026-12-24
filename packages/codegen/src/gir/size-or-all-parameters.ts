/**
 * The parameters GIR types as `gsize`, keyed by `<C identifier>:<parameter>`, whose callee documents `-1` as
 * everything: the whole string, or all the data after the offset. GIR has no annotation for it.
 */
const SIZE_OR_ALL_PARAMETERS: ReadonlySet<string> = new Set([
    "g_key_file_load_from_data:length",
    "gst_audio_buffer_truncate:samples",
    "gst_buffer_copy_into:size",
    "gst_buffer_copy_region:size",
    "gst_buffer_extract_dup:size",
]);

export { SIZE_OR_ALL_PARAMETERS };
