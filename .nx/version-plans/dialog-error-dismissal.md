---
__default__: minor
---

`Gtk.DialogError.isDismissal(error)` tells whether a rejected file, color, font or alert dialog call was dismissed by the user or cancelled, so code awaiting a dialog no longer compares the error's domain and codes by hand.
