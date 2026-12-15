---
__default__: patch
---

A class passed to `registerClass` with `implements` can now name its own registered type in a vfunc's parameters and return type, including a generic class under TypeScript 6; TypeScript checks vfunc signatures through the class's own `implements …Impl` clause.
