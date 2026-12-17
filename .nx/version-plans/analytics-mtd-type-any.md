---
__default__: minor
---

More calls work from JavaScript: `GstAnalytics.MTD_TYPE_ANY` is `null` and matches metadata of any type, `Gst.Buffer.foreachMeta` lends its callback each meta of the buffer, `GObject.SignalQuery.paramTypes` returns a signal's parameter types, and `Gio.DBusObjectManagerClient.new` accepts a `null` name.
