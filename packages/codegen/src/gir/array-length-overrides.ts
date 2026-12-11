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
    ["g_hmac_new:key", "key_len"],
    ["g_hmac_update:data", "length"],
    ["GSettingsClass.change_event:keys", "n_keys"],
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
