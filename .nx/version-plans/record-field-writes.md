---
__default__: patch
---

Records read where their library keeps them now refuse field writes and are typed `ReadonlyView<T>`, and fields that hold a record pointer, a union tag or the state of a mapping have no setters.
