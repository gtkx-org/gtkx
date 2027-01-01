---
__default__: patch
---

`close()` and `runDispose()` of a `Gdk.Display` now clear the display's current OpenGL context first. An OpenGL context of another display stays current.
