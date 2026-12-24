---
__default__: patch
---

`userEvent.dragAndDrop` no longer rejects because no drag began when it drags a tab in a window that has grown since it opened, or on a machine where a frame takes long.
