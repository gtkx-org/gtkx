---
__default__: patch
---

In a workspace, `gtkx build`, `gtkx deploy` and Vitest now stop with an error naming the library to add to `libraries` when a shared package imports a GIR library the app has not declared, as they already did for the app's own imports. Such an app no longer builds and packages without that library among its dependencies.
