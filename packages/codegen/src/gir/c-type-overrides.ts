const PARAMETER_C_TYPE_OVERRIDES: Map<string, string> = new Map([
    ["g_task_return_value:result", "const GValue*"],
    ["g_time_val_to_iso8601:time_", "const GTimeVal*"],
    ["gsk_path_point_copy:point", "const GskPathPoint*"],
    ["gst_structure_get_array:structure", "const GstStructure*"],
    ["gst_structure_get_list:structure", "const GstStructure*"],
]);

export { PARAMETER_C_TYPE_OVERRIDES };
