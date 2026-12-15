---
__default__: patch
---

A callback or virtual function returning a result C cannot take, such as a typed array for an owned array or a record lent by an earlier call, now makes the call that invoked it throw instead of ending the process or handing C NULL.
