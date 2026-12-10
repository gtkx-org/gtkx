---
__default__: patch
---

The children of an element passed to a read-only property, such as `annotations={<GtkSourceAnnotations>…</GtkSourceAnnotations>}`, are now placed in the object its parent owns, and a child that object cannot hold throws instead of being dropped.
