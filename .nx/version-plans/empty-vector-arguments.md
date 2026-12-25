---
__default__: patch
---

A subclass of `Gio.OutputStream` can now pass an empty array to `super.vfuncWritevAsync`. An asynchronous virtual method called without a callback now also accepts an empty array or `Uint8Array`.
