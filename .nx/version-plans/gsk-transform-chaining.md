---
__default__: minor
---

`Gsk.Transform` steps such as `translate`, `scale` and `rotate` return an identity transform where GTK returns `NULL` for one, so a chain needs no null check after each step and no longer loses the steps after one that reduces to the identity. `invert()` still returns `null` for a transform that cannot be inverted.
