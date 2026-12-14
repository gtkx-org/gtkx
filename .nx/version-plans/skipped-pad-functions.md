---
__default__: patch
---

A GStreamer pad event, query or internal links function that GTKX skips while the main thread stays inside a native call now runs the default GStreamer gives every pad, so the stream carries on instead of failing with "Internal data stream error".
