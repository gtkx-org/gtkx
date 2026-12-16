---
__default__: patch
---

`Gio.createDBusProxy()` and its proxies' methods now reject with a `TypeError`, instead of never settling, when GDBus would refuse an argument such as a `null` bus name on a message bus; `Gio.exportDBusObject()` throws for an invalid interface name.
