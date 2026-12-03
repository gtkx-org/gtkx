---
__default__: patch
---

A `GtkGLArea` renders a new frame when its `onRender` handler changes, as a `GtkDrawingArea` redraws when its `drawFunc` changes. A handler that captured new state no longer leaves the area showing the previous frame until something else redraws it.
