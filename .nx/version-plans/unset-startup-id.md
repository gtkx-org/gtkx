---
__default__: patch
---

Setting the `startupId` of a shown `Gtk.Window` to `null` no longer ends the app on GTK 4.22. `setStartupId()` and the `startupId` property now accept `null` in their types too.
