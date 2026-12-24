---
__default__: patch
---

Filtering a `ListView` or `ColumnView` with `sections` or a tree, or expanding and collapsing many rows through `expandedIds`, no longer freezes the window: GTK now fills the view once, not once for each section, run of rows or branch.
