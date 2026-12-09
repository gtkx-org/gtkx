/**
 * The C identifier of the finish function of an async function whose GIR omits its `glib:finish-func`, keyed by the
 * C identifier of the async function.
 */
const FINISH_FUNC_OVERRIDES: Map<string, string> = new Map([
    /* TODO: Pair these async functions with the finish function their documentation names until each library's
     * GIR does. Remove an entry once every release of its library that GTKX supports carries the annotation.
     * https://github.com/gtkx-org/gtkx/issues/1321
     */
    ["g_file_replace_contents_bytes_async", "g_file_replace_contents_finish"],
    ["nm_device_wifi_request_scan_options_async", "nm_device_wifi_request_scan_finish"],
    ["secret_password_storev_binary", "secret_password_store_finish"],
    ["vte_pty_spawn_with_fds_async", "vte_pty_spawn_finish"],
    ["wp_event_hook_run", "wp_event_hook_finish"],
]);

export { FINISH_FUNC_OVERRIDES };
