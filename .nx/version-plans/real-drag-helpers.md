---
__default__: patch
---

`userEvent.drop` and `userEvent.dragAndDrop` now drag with the headless display's pointer, so drop targets get a real `Gdk.Drop` and run `accept`, and drag sources get the press point and `drag-cancel` as a user's drag gives them; `gtkx_drag_and_drop` says when no drop target took the drop.
