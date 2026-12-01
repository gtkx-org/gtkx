---
__default__: minor
---

Add the remaining GtkBuilder child-type slots: `GtkActionBar` takes a `center` widget, `GtkNotebook` takes `actionStart` and `actionEnd` widgets beside its tabs, and `GtkNotebookPage` takes a `tab` widget in place of its `tabLabel` text. `Gtk.Notebook.setActionWidget` now accepts `null` to remove an action widget.
