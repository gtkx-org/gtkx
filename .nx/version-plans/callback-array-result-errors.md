---
__default__: patch
---

A callback or virtual function that returns an array its native caller does not take ownership of, and that cannot be passed to C, such as one of the wrong length for a fixed-size array, now makes the call that invoked it throw instead of handing C a NULL array.
