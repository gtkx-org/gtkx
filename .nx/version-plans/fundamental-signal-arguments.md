---
__default__: patch
---

A handler for `GtkEventControllerLegacy`'s `event` signal receives each `Gdk.Event` instead of crashing the process on the first event. The same holds for any signal argument whose type is a fundamental type from outside GLib.
