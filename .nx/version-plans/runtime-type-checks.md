---
__default__: minor
---

Arguments and signal emissions no longer check at run time for a value the TypeScript types exclude, such as a number for an array or a callback, so `CallbackMarshalError` and `ClosureMarshalError` are deprecated and will be removed in 3.0.
