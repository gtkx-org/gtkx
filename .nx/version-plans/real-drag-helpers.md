---
__default__: patch
---

`userEvent.drop` and `userEvent.dragAndDrop` now drag with the headless display's pointer, so drop targets get a real `Gdk.Drop`, `accept` handlers and `GtkDropTargetAsync` run, and drag sources get the press point, `drag-cancel` and `deleteData` as a user's drag gives them.
