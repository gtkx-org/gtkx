---
__default__: patch
---

`gtkx codegen` now refuses a library that needs another version of a namespace the bindings already hold, such as `Vte-2.91`, which needs GTK 3, and names the library and both versions instead of generating bindings that do not typecheck.
