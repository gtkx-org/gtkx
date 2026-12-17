---
__default__: minor
---

`once(object, name)` from `@gtkx/runtime` returns a promise of a signal's next emission, typed with the signal's arguments, as Node's `events.once` does. Its options take a `signal` to cancel the wait, a `filter` that picks the emission and a `rejectOn` signal that rejects, such as `load-failed` beside `load-changed`.
