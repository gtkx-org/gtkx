---
__default__: minor
---

Element behaviors can define `committed`, which runs once per React commit for each element the commit changed, after all its writes and before layout effects, so a behavior can apply batched changes such as a GES timeline commit once.
