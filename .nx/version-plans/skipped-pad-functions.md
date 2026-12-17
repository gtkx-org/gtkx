---
__default__: patch
---

While the main thread stays inside a native call, a GStreamer pad function that GTKX skips now runs GStreamer's default, so the stream carries on instead of failing, a skipped log handler no longer aborts the process, and skipped callbacks release their arguments.
