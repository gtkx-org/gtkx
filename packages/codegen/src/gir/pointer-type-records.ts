/**
 * Records, by C type, whose GType is a pointer type rather than a boxed type. GIR does not tell the two apart, but GLib
 * cannot copy a pointer type, so GTKX reads a value of one that its library keeps where the library keeps it.
 */
const POINTER_TYPE_RECORDS: ReadonlySet<string> = new Set([
    "GdkDragSurfaceSize",
    "GdkToplevelSize",
    "GskRenderReplay",
    "GstAudioFormatInfo",
    "GstStaticCaps",
    "GstStaticPadTemplate",
    "GstTypeFind",
    "VteEventContext",
]);

export { POINTER_TYPE_RECORDS };
