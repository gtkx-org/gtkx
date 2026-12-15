---
__default__: patch
---

`GLib.VariantType` and `Gtk.WidgetClass.installAction` now throw for a string that is not a valid GVariant type string, and `Gio.DBusNodeInfo.newForXml` throws for XML that declares one. `Panel.WidgetClass.installAction` is omitted; use `Gtk.WidgetClass.installAction`.
