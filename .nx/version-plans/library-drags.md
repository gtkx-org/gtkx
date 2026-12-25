---
__default__: patch
---

`userEvent.drag` and `gtkx_drag` now run the drags of GTK's own widgets, such as selecting text or moving a pane's handle, on the headless display that `@gtkx/vitest` and `gtkx dev --headless` start. The app's gestures around such a widget get `cancel`, as they do for a user.
