---
__default__: patch
---

Page and layout child elements, such as `GtkStackPage` and `GtkGridLayoutChild`, show the last child they are given, so a `Suspense` fallback inside one appears. Development builds warn when an element that shows one child drops a visible one, even for a hidden child.
