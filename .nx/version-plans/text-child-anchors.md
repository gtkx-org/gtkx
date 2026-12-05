---
__default__: patch
---

A `GtkTextBuffer` keeps each `<GtkTextChildAnchor>` and its widget in place when its other children are added, removed or reordered, instead of crashing the app, and a widget swapped inside an anchor replaces the old one. A `replacement` that is not a single character throws a `RangeError` naming the prop, instead of an unrelated error from inside the reconciler.
