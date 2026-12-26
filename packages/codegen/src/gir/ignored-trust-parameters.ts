/**
 * The boolean parameters, keyed by `<C identifier>:<parameter>`, by which a caller claims that serialized data needs
 * no check. The callee passes the claim to GLib, which then reads the data as it finds it, so a call ignores the
 * argument and passes `false`. Each parameter stays until 3.0, optional where it is the last one.
 */
const IGNORED_TRUST_PARAMETERS: ReadonlySet<string> = new Set([
    "g_settings_schema_source_new_from_directory:trusted",
    "g_variant_new_from_bytes:trusted",
    "ostree_content_file_parse:trusted",
    "ostree_content_file_parse_at:trusted",
    "ostree_content_stream_parse:trusted",
]);

export { IGNORED_TRUST_PARAMETERS };
