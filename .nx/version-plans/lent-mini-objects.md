---
__default__: patch
---

A GStreamer mini object, such as a `Gst.Buffer`, that a virtual method, callback or signal handler receives is now borrowed until it returns instead of referenced, so its element can still write to it; keep a copy to use it later.
