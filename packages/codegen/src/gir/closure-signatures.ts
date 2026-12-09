/**
 * The callback type a function invokes a `GObject.Closure` parameter as, keyed by `<C identifier>:<parameter>`. GIR
 * types such a parameter only as a closure.
 */
const PARAMETER_CLOSURE_SIGNATURES: Map<string, string> = new Map([
    /* GIO invokes the progress closure with the two goffset byte counts of GFileProgressCallback, and the ready
     * closure with the source file and the result of GAsyncReadyCallback.
     */
    ["g_file_copy_async_with_closures:progress_callback_closure", "Gio.FileProgressCallback"],
    ["g_file_copy_async_with_closures:ready_callback_closure", "Gio.AsyncReadyCallback"],
    ["g_file_move_async_with_closures:progress_callback_closure", "Gio.FileProgressCallback"],
    ["g_file_move_async_with_closures:ready_callback_closure", "Gio.AsyncReadyCallback"],
]);

export { PARAMETER_CLOSURE_SIGNATURES };
