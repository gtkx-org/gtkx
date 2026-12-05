---
__default__: patch
---

Signal handlers connected through an object's JavaScript object are now disconnected once that JavaScript object is garbage-collected, so a `destroy` handler no longer makes a widget dispose a second time. A virtual function override in a registered class no longer runs on a new, empty JavaScript object when GTK calls it for an instance whose JavaScript object was collected: the implementation it overrides runs instead, as it already did for `vfuncDispose`.
