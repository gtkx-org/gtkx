---
__default__: minor
---

Element behaviors can define `committed`, which runs once per React commit for each element the commit changed, so a behavior can apply batched changes such as a GES timeline commit once. An element passed to a read-only prop that a behavior's `create` takes, such as `play` on `GstPlaySignalAdapter`, now reaches `create` as its object.
