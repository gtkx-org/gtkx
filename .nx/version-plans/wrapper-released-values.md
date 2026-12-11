---
__default__: patch
---

`GLib.Tuples.destroy`, `Pango.AttrIterator.destroy`, `PangoOT.Buffer.destroy`, `GstMpegts.ISO639LanguageDescriptor.descriptorFree`, `Secret.Value.unrefToPassword`, and `GstGL.GLAllocationParams.freeData` and `GLVideoAllocationParams.freeData` are no longer generated, because the wrapper releases the value it holds.
