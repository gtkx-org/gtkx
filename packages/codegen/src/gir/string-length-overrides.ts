/** How an integer parameter measures the string parameter it belongs to. */
type StringLength = {
    /** The string parameter the integer measures. */
    string: string;
    /** What the integer counts: characters, or bytes when absent. */
    unit?: "characters";
    /**
     * The negative values the callee reads as the whole string instead of as a length: any negative value, or `-1`
     * alone. Without it, a negative value is refused.
     */
    wholeString?: "negative" | "minusOne";
    /** The parameter holding the offset in the string, in the same unit, that the integer counts from. */
    offset?: string;
};

/**
 * Integer parameters that hold the length of a string parameter of the same callable, which GIR leaves untied to it.
 * Keys are `<C identifier>:<integer parameter>`, `<class struct C type>.<virtual method>:<integer parameter>` or
 * `<C type>::<signal>:<integer parameter>`. A call passes the string as a copy of its own bytes, so it refuses a
 * length that runs past the end of that copy; an emission does the same. A handler or virtual method override
 * receives the string C passes only as far as the integer reaches. Each entry was checked against the callee's
 * documentation or source: the callee may read as many bytes or characters as the integer says. An integer the callee
 * reads only as a maximum, stopping at the end of the string, is not listed.
 */
const PARAMETER_STRING_LENGTH_OVERRIDES: Map<string, StringLength> = new Map([
    ["as_metadata_parse_data:data_len", { string: "data", wholeString: "minusOne" }],
    ["as_metadata_parse_desktop_data:data_len", { string: "data", wholeString: "minusOne" }],
    ["g_ascii_strdown:len", { string: "str", wholeString: "negative" }],
    ["g_ascii_strup:len", { string: "str", wholeString: "negative" }],
    ["g_compute_checksum_for_string:length", { string: "str", wholeString: "negative" }],
    ["g_compute_hmac_for_string:length", { string: "str", wholeString: "negative" }],
    ["g_data_input_stream_read_upto:stop_chars_len", { string: "stop_chars", wholeString: "negative" }],
    ["g_data_input_stream_read_upto_async:stop_chars_len", { string: "stop_chars", wholeString: "negative" }],
    ["g_filename_from_utf8:len", { string: "utf8string", wholeString: "negative" }],
    ["g_filename_to_utf8:len", { string: "opsysstring", wholeString: "negative" }],
    ["g_io_channel_set_line_term:length", { string: "line_term", wholeString: "negative" }],
    ["g_key_file_load_from_data:length", { string: "data", wholeString: "minusOne" }],
    ["g_locale_from_utf8:len", { string: "utf8string", wholeString: "negative" }],
    ["g_markup_escape_text:length", { string: "text", wholeString: "negative" }],
    ["g_markup_parse_context_parse:text_len", { string: "text", wholeString: "negative" }],
    ["g_pattern_spec_match:string_length", { string: "string" }],
    ["g_regex_escape_nul:length", { string: "string", wholeString: "negative" }],
    ["g_regex_escape_string:length", { string: "string", wholeString: "negative" }],
    ["g_scanner_input_text:text_len", { string: "text" }],
    ["g_string_append_len:len", { string: "val", wholeString: "negative" }],
    ["g_string_chunk_insert_len:len", { string: "string", wholeString: "negative" }],
    ["g_string_insert_len:len", { string: "val", wholeString: "negative" }],
    ["g_string_new_len:len", { string: "init", wholeString: "negative" }],
    ["g_string_overwrite_len:len", { string: "val", wholeString: "negative" }],
    ["g_string_prepend_len:len", { string: "val", wholeString: "negative" }],
    ["g_tls_certificate_new_from_pem:length", { string: "data", wholeString: "minusOne" }],
    ["g_uri_parse_params:length", { string: "params", wholeString: "minusOne" }],
    ["g_uri_unescape_bytes:length", { string: "escaped_string", wholeString: "minusOne" }],
    ["g_utf8_casefold:len", { string: "str", wholeString: "negative" }],
    ["g_utf8_collate_key:len", { string: "str", wholeString: "negative" }],
    ["g_utf8_collate_key_for_filename:len", { string: "str", wholeString: "negative" }],
    ["g_utf8_make_valid:len", { string: "str", wholeString: "negative" }],
    ["g_utf8_normalize:len", { string: "str", wholeString: "negative" }],
    ["g_utf8_offset_to_pointer:offset", { string: "str", unit: "characters" }],
    ["g_utf8_strdown:len", { string: "str", wholeString: "negative" }],
    ["g_utf8_strreverse:len", { string: "str", wholeString: "negative" }],
    ["g_utf8_strup:len", { string: "str", wholeString: "negative" }],
    ["g_utf8_substring:end_pos", { string: "str", unit: "characters", wholeString: "minusOne" }],
    ["g_utf8_substring:start_pos", { string: "str", unit: "characters" }],
    ["gcr_secret_exchange_send:secret_len", { string: "secret", wholeString: "negative" }],
    ["gst_id_str_is_equal_to_str_with_len:len", { string: "s2" }],
    ["gst_id_str_set_with_len:len", { string: "value" }],
    ["gst_vulkan_create_shader:size", { string: "code" }],
    ["gtk_builder_add_from_string:length", { string: "buffer", wholeString: "negative" }],
    ["gtk_builder_add_objects_from_string:length", { string: "buffer", wholeString: "negative" }],
    ["gtk_builder_extend_with_template:length", { string: "buffer", wholeString: "negative" }],
    ["gtk_builder_new_from_string:length", { string: "string", wholeString: "negative" }],
    ["gtk_css_provider_load_from_data:length", { string: "data", wholeString: "negative" }],
    ["gtk_editable_insert_text:length", { string: "text", wholeString: "minusOne" }],
    ["gtk_entry_buffer_insert_text:n_chars", { string: "chars", unit: "characters", wholeString: "negative" }],
    ["gtk_entry_buffer_new:n_initial_chars", { string: "initial_chars", unit: "characters", wholeString: "negative" }],
    ["gtk_entry_buffer_set_text:n_chars", { string: "chars", unit: "characters", wholeString: "negative" }],
    ["gtk_im_context_set_surrounding:len", { string: "text", wholeString: "negative" }],
    ["gtk_im_context_set_surrounding_with_selection:len", { string: "text", wholeString: "negative" }],
    ["gtk_source_search_context_replace:replace_length", { string: "replace", wholeString: "negative" }],
    ["gtk_source_search_context_replace_all:replace_length", { string: "replace", wholeString: "negative" }],
    ["gtk_text_buffer_insert:len", { string: "text", wholeString: "negative" }],
    ["gtk_text_buffer_insert_at_cursor:len", { string: "text", wholeString: "negative" }],
    ["gtk_text_buffer_insert_interactive:len", { string: "text", wholeString: "negative" }],
    ["gtk_text_buffer_insert_interactive_at_cursor:len", { string: "text", wholeString: "negative" }],
    ["gtk_text_buffer_insert_markup:len", { string: "markup", wholeString: "negative" }],
    ["gtk_text_buffer_set_text:len", { string: "text", wholeString: "negative" }],
    ["GtkEditable::insert-text:length", { string: "text" }],
    ["GtkEditableInterface.do_insert_text:length", { string: "text" }],
    ["GtkEditableInterface.insert_text:length", { string: "text", wholeString: "minusOne" }],
    ["GtkEntryBufferClass.insert_text:n_chars", { string: "chars", unit: "characters" }],
    ["GtkIMContextClass.set_surrounding:len", { string: "text" }],
    ["GtkIMContextClass.set_surrounding_with_selection:len", { string: "text" }],
    ["GtkTextBuffer::insert-text:len", { string: "text", wholeString: "negative" }],
    ["GtkTextBufferClass.insert_text:new_text_length", { string: "new_text", wholeString: "negative" }],
    ["jsc_context_check_syntax:length", { string: "code", wholeString: "negative" }],
    ["jsc_context_evaluate:length", { string: "code", wholeString: "negative" }],
    ["jsc_context_evaluate_with_source_uri:length", { string: "code", wholeString: "negative" }],
    ["json_gobject_from_data:length", { string: "data", wholeString: "negative" }],
    ["json_gvariant_deserialize_data:length", { string: "json", wholeString: "negative" }],
    ["json_parser_load_from_data:length", { string: "data", wholeString: "negative" }],
    ["nice_agent_send:len", { string: "buf" }],
    ["pango_find_base_dir:length", { string: "text", wholeString: "negative" }],
    ["pango_find_paragraph_boundary:length", { string: "text", wholeString: "negative" }],
    ["pango_glyph_string_index_to_x:length", { string: "text" }],
    ["pango_glyph_string_index_to_x_full:length", { string: "text" }],
    ["pango_glyph_string_x_to_index:length", { string: "text" }],
    ["pango_itemize:length", { string: "text", offset: "start_index" }],
    ["pango_itemize_with_base_dir:length", { string: "text", offset: "start_index" }],
    ["pango_layout_set_markup:length", { string: "markup", wholeString: "negative" }],
    ["pango_layout_set_markup_with_accel:length", { string: "markup", wholeString: "negative" }],
    ["pango_parse_markup:length", { string: "markup_text", wholeString: "negative" }],
    ["pango_shape:length", { string: "text", wholeString: "minusOne" }],
    ["pseudo_tcp_socket_notify_packet:len", { string: "buffer" }],
    ["pseudo_tcp_socket_send:len", { string: "buffer" }],
    ["secret_value_new:length", { string: "secret", wholeString: "negative" }],
    ["soup_headers_parse:len", { string: "str" }],
    ["soup_headers_parse_request:len", { string: "str" }],
    ["soup_headers_parse_response:len", { string: "str" }],
    ["spelling_checker_check_word:word_len", { string: "word", wholeString: "negative" }],
    ["spelling_dictionary_contains_word:word_len", { string: "word", wholeString: "negative" }],
    ["spelling_dictionary_list_corrections:word_len", { string: "word", wholeString: "negative" }],
    ["vte_regex_new_for_match:pattern_length", { string: "pattern", wholeString: "minusOne" }],
    ["vte_regex_new_for_match_full:pattern_length", { string: "pattern", wholeString: "minusOne" }],
    ["vte_regex_new_for_search:pattern_length", { string: "pattern", wholeString: "minusOne" }],
    ["vte_regex_new_for_search_full:pattern_length", { string: "pattern", wholeString: "minusOne" }],
    ["vte_uuid_new_from_string:len", { string: "str", wholeString: "minusOne" }],
    ["vte_uuid_new_v5:len", { string: "data", wholeString: "minusOne" }],
    ["vte_uuid_validate_string:len", { string: "str", wholeString: "minusOne" }],
    ["VteTerminal::commit:size", { string: "text" }],
    ["VteTerminalClass.commit:size", { string: "text" }],
    ["webkit_input_method_context_notify_surrounding:length", { string: "text", wholeString: "negative" }],
    ["webkit_web_view_call_async_javascript_function:length", { string: "body", wholeString: "negative" }],
    ["webkit_web_view_evaluate_javascript:length", { string: "script", wholeString: "negative" }],
    ["WebKitInputMethodContextClass.notify_surrounding:length", { string: "text" }],
    ["wp_spa_json_new_from_stringn:len", { string: "json_str" }],
]);

export { PARAMETER_STRING_LENGTH_OVERRIDES };
