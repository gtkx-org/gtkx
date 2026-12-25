---
__default__: patch
---

Development builds warn when a prop such as `visibleChildName` or `visiblePageName` names no child, and when an element that shows one child drops a visible one. Page and layout child elements, such as `GtkStackPage`, show the last child they are given, so a `Suspense` fallback inside one appears.
