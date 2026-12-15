---
__default__: minor
---

The `onNotify…` props and `notify::` signal names of write-only properties, such as `onNotifyBackground` on `GtkTextTag`, are deprecated and will be removed in 3.0, because GObject never emits `notify` for them.
