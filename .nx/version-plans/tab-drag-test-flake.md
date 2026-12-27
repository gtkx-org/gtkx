---
__default__: patch
---

`userEvent.dragAndDrop` no longer rejects now and then, on a busy machine, because no drag began when it drags a tab of one `GtkNotebook` to another.
