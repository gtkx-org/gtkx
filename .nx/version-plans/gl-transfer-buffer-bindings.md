---
__default__: patch
---

In `@gtkx/gl`, pixel readers and uploads that take a typed array throw a `RangeError` while a buffer is bound to `PIXEL_PACK_BUFFER` or `PIXEL_UNPACK_BUFFER`, and `getQueryObjectiv` and its variants throw one while a buffer is bound to `QUERY_BUFFER`.
