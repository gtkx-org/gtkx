---
__default__: patch
---

Filtering a `ListView` or `ColumnView` with `sections` or a tree, or expanding and collapsing many rows through `expandedIds`, no longer freezes the window. A row removed from a `ColumnView` no longer mounts its cells again when the view is hidden and shown.
