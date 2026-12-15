---
__default__: patch
---

A hash table argument that takes ownership of plain record values now frees the copies GTKX passes, instead of leaking them.
