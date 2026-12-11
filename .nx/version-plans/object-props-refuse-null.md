---
__default__: patch
---

Object props whose setter refuses `null`, such as `visibleChild` on `GtkStack`, no longer accept `null` in their types, and setters that take `NULL` to clear their property, such as `Gtk.Range.setAdjustment`, now accept `null`.
