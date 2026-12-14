---
__default__: minor
---

The `v3NullableGetters` future flag makes a property's getter return what the property reads, so `Gtk.AlertDialog.getMessage` returns `string | null`, and GTKX 3 will make this the default.
