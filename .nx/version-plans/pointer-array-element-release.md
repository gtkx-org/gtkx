---
__default__: patch
---

A `GPtrArray` that GTKX hands to C now frees the records, instances and strings it holds when C releases it, so `GstMpegts.Section.fromPat` no longer leaks the programs it is given.
