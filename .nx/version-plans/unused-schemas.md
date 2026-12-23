---
__default__: patch
---

A settings schema that only an unused file imports no longer stops codegen, `gtkx dev`, `gtkx build` or Vitest when it is malformed or declares the ID of another schema. The error for a schema that your app loads now names the file that imports it.
