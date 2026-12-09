import type { GirParameter } from "./parameter.js";

/**
 * Directions that replace the ones GIR declares, keyed by `<C identifier>:<parameter>` or, for a virtual method,
 * `<class struct C type>.<virtual method>:<parameter>`.
 */
const PARAMETER_DIRECTION_OVERRIDES: Map<string, GirParameter["direction"]> = new Map([
    /* The caller initializes this GValue to select the requested type, but Gdk metadata describes it as a
     * fresh output.
     */
    ["gdk_content_provider_get_value:value", "inout"],
    /* GIR leaves these pointers to one value without a direction. The callee only writes through them. */
    ["g_io_channel_read_line_string:terminator_pos", "out"],
    ["g_timer_elapsed:microseconds", "out"],
    ["gtk_source_view_get_mark_attributes:priority", "out"],
    ["hb_ot_layout_script_find_language:language_index", "out"],
    ["hb_ot_var_find_axis:axis_index", "out"],
    ["GdkPixbufAnimationClass.get_size:height", "out"],
    ["GdkPixbufAnimationClass.get_size:width", "out"],
    ["GtkWidgetClass.compute_expand:hexpand_p", "out"],
    ["GtkWidgetClass.compute_expand:vexpand_p", "out"],
    /* GIR leaves this pointer without a direction. The callee reads the handler id and clears it. */
    ["g_clear_signal_handler:handler_id_ptr", "inout"],
]);

export { PARAMETER_DIRECTION_OVERRIDES };
