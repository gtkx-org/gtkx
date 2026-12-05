---
__default__: patch
---

Reading a `GObject.Value` whose type has no JavaScript form returns the string the type's registered transform produces instead of throwing. GStreamer's caps values read this way: `Gst.Structure.getValue` returns `'30000/1001'` for a fraction, `'{ "RGBA", "NV12" }'` for a list of formats and `'[16,4096]'` for an integer range, and `new GObject.Value().init(Gst.Fraction)` no longer throws.
