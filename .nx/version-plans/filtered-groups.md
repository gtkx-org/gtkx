---
__default__: patch
---

Filtering a `ListView` or `ColumnView` with `sections` or a tree, or a list from `useFlattenListModel` or `useTreeListModel`, no longer freezes the window: GTK now fills the view once for the whole filter, not once for each section or run of rows.
