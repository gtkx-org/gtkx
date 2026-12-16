---
__default__: patch
---

`Gio.createDBusProxy()` and the D-Bus constructors and calls now reject with a `TypeError` when GDBus would refuse an argument, such as a `null` bus name on a message bus connection, instead of logging a critical and never settling.
