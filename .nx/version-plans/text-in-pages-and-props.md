---
__default__: patch
---

Text rendered inside a stack page, an object a parent owns or an element passed as a prop now throws the same error as text anywhere else outside a `<GtkLabel>` or `<GtkTextBuffer>`, instead of being dropped without one.
