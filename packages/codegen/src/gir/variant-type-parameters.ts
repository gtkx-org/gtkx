/**
 * The string parameters, keyed by `<C identifier>:<parameter>`, that the callee passes to GLib as a GVariant type string
 * without checking it. GLib measures such a string by the type it spells rather than by its terminator, so a call
 * refuses a string `GLib.VariantType.stringIsValid` rejects before it reaches the callee. GIR describes such a
 * parameter as any other string.
 */
const VARIANT_TYPE_PARAMETERS: ReadonlySet<string> = new Set([
    "g_variant_type_new:type_string",
    "gtk_widget_class_install_action:parameter_type",
    "panel_widget_class_install_action:parameter_type",
    "panel_workbench_class_install_action:parameter_type",
    "panel_workspace_class_install_action:parameter_type",
]);

export { VARIANT_TYPE_PARAMETERS };
