---
__default__: patch
---

Records read where their library keeps them are now typed `ReadonlyView<T>` and refuse field writes, and fields that hold a pointer, a string, a reference count or the count of an array, such as `Pango.Analysis.font` and `GdkPixbuf.PixbufFormat.name`, are read-only and no longer constructor props. Copy a record to change it, or set such values through the functions of their library.
