---
__default__: patch
---

A row removed from a `ColumnView` no longer mounts its cells again when the view is hidden and shown, or returns to a window, while JavaScript still holds the row, as after a test query.
