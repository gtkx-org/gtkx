---
__default__: patch
---

`new` on `Pango.Layout` and other classes whose working objects only their library creates throws, instead of returning an object that ends the process when it is used.
