---
__default__: patch
---

Nullable `GList`, `GSList` and sized array results are typed as arrays without `| null`, because they are always arrays: `Gst.DeviceMonitor.getDevices()` returns `Gst.Device[]` and `Gsk.Stroke.getDash()` returns `number[]`. Code that checks them for `null` still compiles.
