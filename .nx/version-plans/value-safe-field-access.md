---
__default__: patch
---

`read`, `write`, `t.field` and `t.fieldAt` now work only on memory that holds no pointer and no GType: a block `alloc` made without a type, or a record whose layout holds plain values only. On any other record, such as a `GObject.Value`, they throw; use the record's generated field accessors instead. `GObject.EnumClass.gTypeClass` and `GObject.FlagsClass.gTypeClass` are now read-only.
