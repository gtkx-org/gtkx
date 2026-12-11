---
__default__: patch
---

Importing `@gtkx/gl` no longer binds every OpenGL command at startup: each command binds on its first call, and production bundles keep only the commands an app calls.
