---
__default__: patch
---

`close()` and `runDispose()` of a `Gdk.Display` now destroy the windows that are still open on the display and clear its current OpenGL context. An OpenGL context of another display stays current.
