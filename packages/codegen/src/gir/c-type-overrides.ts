/**
 * C types that replace the ones GIR declares for a parameter, keyed by `<C identifier>:<parameter>` or, for a virtual
 * method, `<class struct C type>.<virtual method>:<parameter>`. A `GObject.Value` parameter whose C type is `const`
 * also accepts the JavaScript value to store in it.
 */
const PARAMETER_C_TYPE_OVERRIDES: Map<string, string> = new Map([
    /* The task copies this value, which GLib declares without const. */
    ["g_task_return_value:result", "const GValue*"],
]);

export { PARAMETER_C_TYPE_OVERRIDES };
