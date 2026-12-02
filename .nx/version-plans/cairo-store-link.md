---
__default__: patch
---

Codegen links `@gtkx/cairo` into the generated bindings in a pnpm project that does not list it as a direct dependency. It used to generate bindings without it, so `gtkx dev` failed with `ERR_MODULE_NOT_FOUND` for `@gtkx/cairo` as soon as the app imported `gdk`, `gsk`, `gtk` or `pangocairo`.
