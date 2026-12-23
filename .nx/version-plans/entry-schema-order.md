---
__default__: patch
---

When an app imports its settings schema through a path alias or a workspace package, `gtkx dev` and Vitest now use that schema instead of an unused one that declares the same ID.
