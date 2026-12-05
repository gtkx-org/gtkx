---
__default__: minor
---

`defineBehavior` takes the element's props type as a second type argument, as in `defineBehavior<Gtk.Window, GtkWindowProps>`. The hooks then read the props it declares without casts, and the prop names `update` returns are checked against it.
