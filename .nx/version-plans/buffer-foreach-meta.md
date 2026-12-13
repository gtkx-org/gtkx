---
__default__: patch
---

`Gst.Buffer.foreachMeta` no longer throws: its callback is lent each meta of the buffer until it returns and, on a writable buffer, can remove a meta by returning `null` in its place.
