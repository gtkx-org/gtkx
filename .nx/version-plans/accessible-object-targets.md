---
__default__: minor
---

`userEvent` pointer helpers now act on accessible objects that are not widgets, such as the points of a chart, and on the links of a label, and `gtkx_query_widgets` finds these objects with `nonWidgets`. Scrolling, zooming and rotating take the point to act at, and hovering shows the widget's tooltip at once.
