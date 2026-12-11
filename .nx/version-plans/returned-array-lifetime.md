---
__default__: patch
---

A virtual method that returns a borrowed array, such as `vfuncGetSupportedTypes` in a `Gio.AppInfo` implementation, now keeps only its latest result until it returns other values or its instance is finalized, instead of a copy of every result.
