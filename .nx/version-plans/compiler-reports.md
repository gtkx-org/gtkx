---
__default__: patch
---

`gtkx dev` now warns after each save about a function the React Compiler leaves uncompiled, with its name and the position of the code that stopped the compiler. A component that calls `watch()` from `@gtkx/forms` is left uncompiled and no longer shows stale values.
