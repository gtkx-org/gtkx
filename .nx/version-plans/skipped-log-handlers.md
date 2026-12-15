---
__default__: patch
---

A log handler set with `GLib.logSetHandler` that GTKX skips on another thread, because the main thread stays inside a native call, no longer aborts the process: GLib's default handler prints the message instead.
