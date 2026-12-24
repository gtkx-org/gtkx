---
__default__: patch
---

`gtkx deploy` now requires the libraries of a binding store that the app reuses with `codegen: false`, and stops when the bindings do not record their libraries.
