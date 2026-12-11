/**
 * GStreamer mini objects, by C type, whose GIR declares no fields. Every other mini object embeds `GstMiniObject`, or
 * another mini object, as its first field, which is how GTKX recognizes it.
 */
const OPAQUE_MINI_OBJECT_RECORDS: ReadonlySet<string> = new Set([
    "GstBufferList",
    "GstContext",
    "GstDateTime",
    "GstHipEvent",
    "GstHipGraphicsResource",
    "GstHipStream",
    "GstSample",
    "GstToc",
    "GstTocEntry",
    "GstUri",
    "GstVideoOverlayComposition",
    "GstVideoOverlayRectangle",
]);

export { OPAQUE_MINI_OBJECT_RECORDS };
