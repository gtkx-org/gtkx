---
__default__: minor
---

A signal handler, callback or virtual function override that a library calls on another thread, such as a GStreamer pad probe or `appsink` `new-sample` handler, runs on the main thread while the calling thread waits, instead of being skipped. A `GLib.Error` that a handler receives stays readable after it returns. A callback with an inout object or boxed argument, such as the one `Gst.BufferList.foreach` takes, receives the item instead of `null`, and the item it returns takes its place. `GtkEventControllerLegacy`'s `event` handler receives each `Gdk.Event` instead of crashing the process. Handlers connected through a JavaScript object are disconnected once that object is garbage-collected, so a `destroy` handler no longer makes a widget dispose twice.
