---
__default__: patch
---

TypeScript now rejects a signal name with an upper-case letter in `registerClass` and `withSignals`, which no longer check for one at run time.
