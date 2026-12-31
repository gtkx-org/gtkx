---
__default__: patch
---

`Gst.Element.setState()` no longer takes 100 ms longer when a streaming thread waits for a signal handler, pad probe or bus sync handler that the app has just removed: the callbacks that are already waiting run before the state changes.
