---
__default__: patch
---

A callback or virtual function that returns an array or hash table its native caller takes ownership of, and that cannot be passed to C, such as a typed array, now makes the call that invoked it throw instead of ending the process with an uncaught error.
