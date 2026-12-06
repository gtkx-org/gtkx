---
__default__: patch
---

Field reads and writes are now checked against the size of the memory they address, which GTKX takes from the record layout, the type's instance or class size, or the allocation. They are refused on memory of unknown size, such as a GObject instance, an opaque boxed value or a pointer a function returns. `read`, `write`, `t.field` and `t.fieldAt` now accept value types only: numbers, booleans, enums, flags and inline records that hold no pointers. Generated record accessors keep reading and writing string, object, record and array fields.
