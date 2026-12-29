const IGNORED_TRUST_PARAMETERS: ReadonlySet<string> = new Set([
    "g_settings_schema_source_new_from_directory:trusted",
    "g_variant_new_from_bytes:trusted",
    "ostree_content_file_parse:trusted",
    "ostree_content_file_parse_at:trusted",
    "ostree_content_stream_parse:trusted",
]);

export { IGNORED_TRUST_PARAMETERS };
