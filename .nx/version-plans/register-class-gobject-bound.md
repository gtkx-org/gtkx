---
__default__: patch
---

TypeScript now rejects a class passed to `registerClass` that does not extend a GObject class, and `registerClass` no longer checks for one at run time.
