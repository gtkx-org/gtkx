---
__default__: patch
---

In a workspace, `gtkx build`, `gtkx deploy` and Vitest now fail when a shared package imports a GIR library the app has not declared in `libraries`.
