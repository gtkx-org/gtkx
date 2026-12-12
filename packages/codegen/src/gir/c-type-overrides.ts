/**
 * C types that replace the ones GIR declares for a parameter, the instance parameter included, keyed by
 * `<C identifier>:<parameter>` or, for a virtual method, `<class struct C type>.<virtual method>:<parameter>`. A
 * `GObject.Value` parameter whose C type is `const` also accepts the JavaScript value to store in it, and a record
 * parameter whose C type is `const` accepts a record its library lends as `const`.
 */
const PARAMETER_C_TYPE_OVERRIDES: Map<string, string> = new Map([
    /* The task copies this value, which GLib declares without const. */
    ["g_task_return_value:result", "const GValue*"],
    /* These only read the record they are called on, which their library declares without const. */
    ["g_time_val_to_iso8601:time_", "const GTimeVal*"],
    ["gsk_path_point_copy:point", "const GskPathPoint*"],
    ["gst_structure_get_array:structure", "const GstStructure*"],
    ["gst_structure_get_list:structure", "const GstStructure*"],
]);

export { PARAMETER_C_TYPE_OVERRIDES };
