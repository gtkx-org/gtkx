---
__default__: patch
---

Replacing a widget's `layoutManager` now moves its layout child elements, such as `GtkGridLayoutChild`, to the new manager, and these elements work in any widget whose layout manager creates a layout child. A container with `GtkPopover` children keeps every child, in order, when a render inserts or moves children.
