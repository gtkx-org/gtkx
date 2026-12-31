---
__default__: patch
---

Each `gtkx build` of a component library writes all of its modules and declarations, also when `tsconfig.json` sets `emitDeclarationOnly`, `declarationDir` or `tsBuildInfoFile`. The declarations import `@gtkx/gi` and `@gtkx/jsx`, never the library's own generated files.
