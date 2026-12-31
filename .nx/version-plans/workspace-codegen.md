---
__default__: patch
---

`gtkx codegen` reads the `gtkx.config.ts` of the workspace's other packages, so it generates the shared bindings once in a fresh clone and again when any of those configurations changes.
