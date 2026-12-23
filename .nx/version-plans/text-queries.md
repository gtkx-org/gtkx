---
__default__: patch
---

`getByText` no longer matches an entry's placeholder and reads the text a `GtkInscription` shows. The `value` option and `toHaveValue` need a widget that implements `Gtk.AccessibleRange`, since assistive technologies can read the numbers of no other.
