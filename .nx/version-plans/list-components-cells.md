---
__default__: minor
---

`ListView`, `GridView` and `ColumnView` take `shouldRecycle`, which keeps each cell's state and widgets with the GTK list item, so scrolling renders cells in place instead of mounting new ones.
