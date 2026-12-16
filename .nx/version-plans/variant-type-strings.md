---
__default__: patch
---

`GLib.VariantType` and the `installAction` methods of `Gtk.WidgetClass` and `Panel.WidgetClass` now throw for a string that is not a valid GVariant type string, and `Gio.DBusNodeInfo.newForXml` throws for XML that declares one. `GLib.Variant.newFromBytes`, `Gio.SettingsSchemaSource.newFromDirectory`, `OSTree.contentFileParse`, `OSTree.contentFileParseAt` and `OSTree.contentStreamParse` always check their data and ignore `trusted`.
