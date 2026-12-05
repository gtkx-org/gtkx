---
__default__: patch
---

A `GLib.Error` that a signal handler or callback receives stays readable after the handler returns, as in GJS. A callback with an inout object or boxed argument, such as the one `Gst.BufferList.foreach` or `Gst.Pad.stickyEventsForeach` takes, receives the item instead of `null`, and the item it returns takes that item's place: returning the same item keeps it, another replaces it, and `null` removes it.
