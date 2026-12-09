---
__default__: patch
---

When React removes a widget, its `onUnmap` and `onUnrealize` handlers now run while GTK unparents it, so a `GtkGLArea` can delete the GL objects it created in `onRealize` while its context is still alive.
