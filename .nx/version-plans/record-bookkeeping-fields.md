---
__default__: patch
---

Fields of reference-counted records, such as `Gio.DBusInterfaceInfo.refCount`, are now read-only unless their library leaves them to the caller, as with `Gst.Buffer.pts`, and constructors no longer take them or the counts of arrays a record points to, such as `Pango.GlyphString.numGlyphs`.
