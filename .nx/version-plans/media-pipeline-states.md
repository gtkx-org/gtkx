---
__default__: patch
---

`Gst.DeviceMonitor.stop()` waits until the monitor's providers have started, with GStreamer 1.28.3 or newer. A `GES.Pipeline` keeps its internal sinks idle while it stops or changes its mode.
