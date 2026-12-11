---
__default__: patch
---

`GLib.Date.clear` is no longer generated, because it takes a count of dates that one `GLib.Date` cannot hold; `new GLib.Date()` already starts cleared.
