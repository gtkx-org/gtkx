---
__default__: patch
---

Functions that could not work from JavaScript are no longer generated, such as `GLib.Source.new`, `GObject.typeRegisterStatic`, `GLib.parseDebugString`, `GLib.Date.clear`, `Gst.MiniObject.setQdata` and `Gio.DBusInterfaceInfo.cacheBuild`, nor are those that free what their wrapper holds, such as `GLib.Queue.freeFull` and `GLib.Tuples.destroy`. Setup functions that run in a forked child, as in `GLib.spawnAsync`, accept only `null`.
