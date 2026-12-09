---
__default__: patch
---

When React removes a widget that holds the focus, its focus handlers, such as `onNotifyHasFocus` and a focus controller's `onLeave`, no longer run while GTKX moves the focus out of it.
