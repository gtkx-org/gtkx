---
__default__: patch
---

`GLib.VariantType` and the `installAction` methods of `Gtk.WidgetClass` and `Panel.WidgetClass` now throw for a string that is not a valid GVariant type string, and `Gio.DBusNodeInfo.newForXml` throws for XML that declares one. `GLib.Variant.newFromBytes` no longer takes a `trusted` argument and always checks the data.
