---
__default__: patch
---

On Wayland with GTK 4.22, calling `getSurroundingWithSelection()` or `getSurrounding()` on a `Gtk.IMMulticontext` no longer ends the app.
