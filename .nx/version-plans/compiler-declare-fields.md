---
__default__: patch
---

Modules the React Compiler compiles now build with `declare` class fields, and they keep a class field without a value, such as `tag!: string`, as `tsc` and uncompiled modules do.
