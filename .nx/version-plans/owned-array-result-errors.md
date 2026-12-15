---
__default__: patch
---

A callback or virtual function that returns an owned result C cannot take, such as a typed array where C takes ownership of an array, now makes the call that invoked it throw instead of ending the process with an uncaught error.
