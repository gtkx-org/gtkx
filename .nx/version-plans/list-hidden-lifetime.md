---
__default__: patch
---

A `ListView`, `GridView` or `ColumnView` that `Activity` or `Suspense` hides keeps its rows, their component state and its scroll position when it is shown again. Removing a list while one of its rows has the focus no longer leaves the window focused on a row without a parent.
