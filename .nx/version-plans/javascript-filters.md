---
__default__: patch
---

GMime and Camel filters written in JavaScript can now return their output from `vfuncFilter` and `vfuncComplete`. The head room of a buffer is now always 0 for the library, and JavaScript gets the real count.
