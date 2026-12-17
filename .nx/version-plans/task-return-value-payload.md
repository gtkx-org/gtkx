---
__default__: minor
---

More calls take plain values: `Gio.Task.returnValue` takes the result itself, `Gdk.ContentDeserializer.setValue` hands a JavaScript deserializer's result to the reader, and `Gtk.RecentManager.addFull` takes an object such as `{ mimeType: "text/plain", appName: "Notes", appExec: "notes %u" }`.
