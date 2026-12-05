---
__default__: patch
---

Passing a plain JavaScript value where a `GObject.Value` is expected, as `Gtk.Accessible.updateProperty` and `GObject.Object.setProperty` take it, makes half the native calls it made.
