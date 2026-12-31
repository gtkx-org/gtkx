---
__default__: patch
---

`gtkx build` writes every module and declaration of a component library on each build, whatever `tsconfig.json` sets for `tsc`, and the declarations import `@gtkx/gi` and `@gtkx/jsx` instead of files of the library's own bindings.
