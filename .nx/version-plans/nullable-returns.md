---
__default__: minor
---

The new `future.v3NullableReturns` flag types a result as `| null` when its library can return `NULL` although its GIR does not say so, as `Gio.SimpleActionGroup.lookup` does, and `Poppler.IndexIter.new` returns `null` instead of throwing.
