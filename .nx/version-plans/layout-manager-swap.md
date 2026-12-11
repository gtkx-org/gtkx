---
__default__: patch
---

Replacing a widget's `layoutManager` now moves its layout child elements, such as `GtkGridLayoutChild`, to the new manager's layout children, so a grid child keeps its cell.
