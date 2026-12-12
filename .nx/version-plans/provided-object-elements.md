---
__default__: patch
---

A `GtkDragIcon` element, and elements of other objects only their library creates, such as `GtkStyleContext` and `GdkMemoryTexture`, now throw instead of crashing the process, with an error that says what to use.
