---
__default__: patch
---

`GObject.Object.getv()` and the GStreamer `getGValueArray()` methods now return the values they read, which they used to drop, so `getv(names, values)` no longer compiles: call `getv(names)` and use the array it returns.
