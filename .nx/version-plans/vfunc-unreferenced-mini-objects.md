---
__default__: patch
---

The bindings now type a GStreamer mini object without a `ref` method that a virtual method receives, such as the `GstGL.GLMemory` of `GstGL.GLFilter.vfuncFilterTexture`, as `ReadonlyView<T>`, since assigning its fields always threw.
