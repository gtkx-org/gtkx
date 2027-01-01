---
__default__: patch
---

On GTK 4.22, calling `runDispose()` on a `Gtk.FlowBox`, `Gtk.MenuButton` or `Gtk.CustomFilter` with a function no longer ends the app.
