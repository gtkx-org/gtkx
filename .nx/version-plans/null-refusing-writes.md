---
__default__: patch
---

Props and setters that refuse `null`, such as `label` on `GtkLabel`, `visibleChild` on `GtkStack`, every number, boolean and enumeration prop, and `Gio.Notification.setBody`, no longer accept it in their types: pass `undefined` to leave a prop out. Setters that take `NULL` to clear their property, such as `Gtk.Range.setAdjustment`, now accept `null`.
