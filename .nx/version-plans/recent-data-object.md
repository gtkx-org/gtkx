---
__default__: minor
---

`Gtk.RecentManager.addFull` now takes a plain object with the fields of a `Gtk.RecentData`, such as `{ mimeType: "text/plain", appName: "Notes", appExec: "notes %u" }`.
