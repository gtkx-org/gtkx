---
__default__: patch
---

String fields of records, such as `GdkPixbuf.PixbufFormat.name`, and arrays of records that hold strings are now read-only and no longer constructor props; set such values through the functions of their library instead.
