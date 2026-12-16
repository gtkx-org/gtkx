---
__default__: patch
---

`Gst.MiniObject.setQdata()` and `Wp.Transition.setData()` are no longer generated: they could only store a pointer of GTKX's own, which C code reading the data back would misread, so they are left out like their `GObject.Object` counterparts.
