---
__default__: patch
---

A synchronous call that can run JavaScript before it returns, such as one that takes a callback, an object or a record, works on a copy of a typed array or `DataView` over an `ArrayBuffer` and writes what the callee changed back into the view when it returns. A callback that returns a typed array hands native code a copy of it, and a callback that native code invokes while a call reads a view's memory directly does not run: the call throws instead.
