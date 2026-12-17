---
__default__: patch
---

A second copy of `@gtkx/gi`, such as one a library bundled, now fails at load with an error naming both copies instead of replacing the app's classes, and codegen, `gtkx dev` and `gtkx build` restore the link between the generated packages that npm deletes.
