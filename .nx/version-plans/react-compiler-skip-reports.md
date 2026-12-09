---
__default__: minor
---

`gtkx dev`, `gtkx build` and the Vitest plugin warn once about each function the React Compiler skips, with its file, line and the compiler's reason. A skipped component works but re-renders without memoization. The compiler now also compiles the sources of the workspace packages an app uses, and components that destructure with a default value, such as `({ size = 64 })`, which it used to skip without a message. The Vitest plugin leaves test files uncompiled, so a component declared inside a test no longer throws a `ReferenceError`. In `gtkx dev`, errors thrown in the entry module name the line you wrote.
