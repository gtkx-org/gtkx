---
__default__: patch
---

A callback that GTKX skips because the main thread is busy now releases the arguments its caller handed over, such as GStreamer buffers and events, instead of leaking them, and still leaves alone what the caller only lends.
