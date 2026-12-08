/**
 * C identifiers of interface methods meant only for the classes that implement the interface. Under
 * `future.v3InterfaceMethodPrecedence` such a method does not replace the method of the same name a class inherits,
 * so the inherited method keeps the name in both modes. Add an entry when the method's documentation says only
 * implementations or subclasses may call it, or that calling it on a finished object is an error, and its name
 * clashes with an inherited method.
 */
const IMPLEMENTER_METHOD_OVERRIDES: ReadonlySet<string> = new Set([
    /* GTK documents these as for GtkNative implementations only. Called on a window in place of gtk_widget_realize,
     * gtk_native_realize prints criticals and leaves the window unrealized.
     */
    "gtk_native_realize",
    "gtk_native_unrealize",
]);

export { IMPLEMENTER_METHOD_OVERRIDES };
