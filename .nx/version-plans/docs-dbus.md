---
__default__: patch
---

The API documentation of `Gio.exportDBusObject` and `Gio.createDBusProxy` now says to take file descriptors with `stealFds()`, which leaves no copy open, and how to send a signal to a single client.
