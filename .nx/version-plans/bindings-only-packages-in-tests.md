---
__default__: patch
---

`gtkx dev` and the Vitest plugin now load an installed package through Vite when it depends on any GTKX package, not only on `@gtkx/react`. A package that imports `@gtkx/gi` and lists only `@gtkx/runtime`, such as a library of GIO helpers, no longer makes every test file that imports it fail because the runtime was evaluated a second time.
