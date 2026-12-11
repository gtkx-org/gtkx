---
__default__: minor
---

`new` now creates a zero-filled struct for a record with fields but no constructor and no pointer field, such as `HarfBuzz.font_extents_t`, and functions that fill one, such as `HarfBuzz.fontGetHExtents`, are now bound.
