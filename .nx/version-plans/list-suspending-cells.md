---
__default__: patch
---

A row, cell or section header of `ListView`, `GridView`, `ColumnView` or `ListItemFactory` whose content suspends no longer loops until React throws "Maximum update depth exceeded". The cell stays empty until its content resolves, and a `Suspense` boundary above the view does not show its fallback for it.
