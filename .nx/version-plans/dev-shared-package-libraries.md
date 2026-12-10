---
__default__: patch
---

`gtkx dev` now reports an error naming the library, as `gtkx build` does, when a workspace package the app uses imports a GIR library the app does not declare in `libraries`.
