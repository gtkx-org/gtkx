---
__default__: patch
---

The `Gst.Query` that `Gst.PadProbeInfo.getQuery()` returns in a pad probe is now borrowed until the probe returns, so the probe can answer it; a query kept past the probe now throws.
