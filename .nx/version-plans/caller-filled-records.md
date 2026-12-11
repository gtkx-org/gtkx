---
__default__: minor
---

Functions that fill a struct holding pointers in memory the caller provides, such as `GObject.signalQuery` and `GtkSource.Region.getStartRegionIter`, are now bound and return the struct with their other results.
