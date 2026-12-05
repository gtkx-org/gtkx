---
__default__: minor
---

`estimatedItemHeight` and `estimatedItemWidth` on `ListView`, `GridView`, `ColumnView` and `ListItemFactory` are deprecated and will be removed in 3.0, and setting one warns once in development. They only size a cell's blank before its content renders; remove them, and render a widget with `heightRequest` or `widthRequest` for a cell that needs a minimum size.
