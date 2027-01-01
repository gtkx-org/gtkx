---
__default__: patch
---

`Gdk.Display.close()` now clears the display's current OpenGL context before it closes. An OpenGL context of another display stays current.
