---
__default__: minor
---

`useDBusObject` now accepts a property that clients can write as `{ value, onChange }`, which the React Compiler can compile, and returns an object whose typed `emitSignal` emits the interface's signals.
