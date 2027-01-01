---
__default__: patch
---

`StatefulAction` now accepts a `state` built with `map()` when its `stateType` holds tuples, and so does the `value` of a property that `useDBusObject` takes as `{ value, onChange }`.
