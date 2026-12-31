---
__default__: patch
---

Stopping or seeking a GStreamer pipeline right after removing a signal handler, pad probe or bus sync handler no longer blocks the app for 100 ms.
