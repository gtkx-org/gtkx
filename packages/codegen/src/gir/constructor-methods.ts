const CONSTRUCTOR_METHODS: ReadonlySet<string> = new Set([
    /* TODO: GLib declares this as a constructor since 2.87. Remove the entry once GTKX requires GLib 2.88 and
     * Glitter has it.
     * https://github.com/gtkx-org/gtkx/issues/2997
     */
    "g_bytes_new_from_bytes",
]);

export { CONSTRUCTOR_METHODS };
