---
__default__: patch
---

A virtual method that throws now returns -1 to its C caller when it returns a count, such as a stream's `vfuncWriteFn`, so the caller reports the error, and passing `null` where an instance is required names the `null`.
