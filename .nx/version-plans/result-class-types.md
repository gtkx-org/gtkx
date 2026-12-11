---
__default__: minor
---

Calls that return an instance of the class they are given, such as `Gtk.Widget.getAncestor` and `Gdk.Clipboard.readValueAsync`, now type their result as that class, so `widget.getAncestor(Gtk.Box)` returns a `Gtk.Box | null` without a cast.
