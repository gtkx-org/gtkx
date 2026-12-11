---
__default__: minor
---

`once` from `@gtkx/runtime` now takes a `filter` that picks the emission to wait for and a `rejectOn` signal that rejects the promise, such as `load-failed` beside `load-changed`.
