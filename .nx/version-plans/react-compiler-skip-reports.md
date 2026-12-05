---
__default__: minor
---

`gtkx dev`, `gtkx build` and the Vitest plugin warn once about each function the React Compiler skips, with its file, line and the compiler's reason. A skipped component still works, but re-renders without memoization.
