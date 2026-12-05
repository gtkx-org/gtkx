---
__default__: patch
---

`gtkx_take_screenshot` without a `windowId` captures the active window, or the first shown one, instead of failing when the app holds a hidden window, such as the one a `GtkFileDialog` leaves behind.
