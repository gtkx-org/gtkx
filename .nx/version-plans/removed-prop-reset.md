---
__default__: patch
---

Removing a prop now gives its property the default it declares, `null` included, so an image loses its `paintable` and a button its `label`, and elements whose props are all construct-only, such as `GdkCursor` or `GtkStringList`, build a new object when a prop changes instead of throwing.
