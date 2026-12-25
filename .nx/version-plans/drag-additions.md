---
__default__: minor
---

`userEvent.dragAndDrop` now drags what a widget drags itself, such as a tab or a column title, and `userEvent.drop` drops content by MIME type. Both raise a target window that another one covers, and can hold the drag over a widget before the drop, as `gtkx_drag_and_drop` can.
