---
__default__: patch
---

Vitest's `test.env` now sets GTK and GStreamer variables such as `GSK_RENDERER` and `GDK_DEBUG` in GTKX tests, and no longer points a worker away from its private display through variables such as `WAYLAND_DISPLAY`.
