---
__default__: patch
---

`useBindSetting` throws when GSettings cannot bind the key to the property, such as any float property, or when the object has no such property, instead of leaving the property unbound. `tsc` rejects a key whose type GSettings cannot bind to the property's type, where that type is known.
