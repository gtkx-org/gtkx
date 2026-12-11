---
__default__: minor
---

`once(object, name, { signal })` from `@gtkx/runtime` now returns a promise of a signal's next emission, as Node's `events.once` does, typed with the signal's arguments.
