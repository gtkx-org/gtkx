---
__default__: minor
---

`userEvent` pointer helpers now act on accessible objects that are not widgets, such as the points of a chart, and a label's link can be found by its text and clicked. `gtkx_query_widgets` finds these objects when a query sets `nonWidgets`.
