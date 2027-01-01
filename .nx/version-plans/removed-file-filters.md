---
__default__: patch
---

On GTK 4.22, removing a `Gtk.FileFilter` from a file chooser no longer ends the app. The filter still works afterwards and can be added again.
