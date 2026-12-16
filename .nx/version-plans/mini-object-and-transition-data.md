---
__default__: patch
---

`Gst.MiniObject.setQdata()` and `Wp.Transition.setData()` are no longer generated, like their `GObject.Object` counterparts, because JavaScript has no pointer to store with them.
