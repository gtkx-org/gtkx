---
__default__: patch
---

A `ListView` or `ColumnView` shows its first section header when sections replace its items or `renderHeader` arrives after them, and a sectioned one opens at the row your app scrolls it to in `useAfterLayout`. On GTK 4.22, lists also keep a scroll made later in the frame that opens them.
