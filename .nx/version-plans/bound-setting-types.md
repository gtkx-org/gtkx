---
__default__: patch
---

`useBindSetting` now takes an enum key, not an integer key, for an enum property, and works in a component that is generic over the key. In such a component, both hooks also take a relocatable schema's import without `at(path)`.
