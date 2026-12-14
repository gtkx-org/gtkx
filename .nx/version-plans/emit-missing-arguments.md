---
__default__: patch
---

Emitting a signal without an argument it does not let be null, or with `undefined` or `null` for it, now throws a `TypeError` before any handler runs, as a method call does, instead of passing `NULL` to the handlers.
