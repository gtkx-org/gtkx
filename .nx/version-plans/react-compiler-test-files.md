---
__default__: patch
---

The Vitest plugin leaves test files uncompiled, while the components they test stay compiled. A component declared inside a test, with a callback that uses a variable of the test, no longer throws a `ReferenceError`.
