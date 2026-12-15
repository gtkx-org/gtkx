---
__default__: patch
---

`GstAnalytics.RelationMeta.exist` now returns the relation path GStreamer finds instead of an empty array, and no longer leaks the array GStreamer allocates for it.
