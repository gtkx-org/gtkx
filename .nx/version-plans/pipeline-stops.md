---
__default__: patch
---

`Gst.Element.setState()` and the other GStreamer calls that wait for a streaming thread, such as `seekSimple()`, `sendEvent()` and `Gst.Pad.setActive()`, no longer take 100 ms longer when that thread waits for a signal handler, pad probe or bus sync handler that the app has just removed: the callbacks that are already waiting run first.
