---
__default__: patch
---

The React Compiler compiles components and hooks that destructure with a default value, such as `({ size = 64 })`. Under Babel 8 it skipped them without a message, so GTKX runs it under Babel 7 until the compiler supports Babel 8.
