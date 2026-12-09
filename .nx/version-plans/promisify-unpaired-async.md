---
__default__: minor
---

`Gio.File.copyAsync`, `Gio.DBusObjectManagerClient.newForBus` and other async methods that took only a callback now return a promise when you leave the callback out; passing the callback is deprecated and will stop working in 3.0.
