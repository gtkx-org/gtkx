---
__default__: patch
---

On GTK 4.22, reading from a widget after it was destroyed, or in its `destroy` handler, no longer ends the app. `Gtk.Popover`, `Gtk.MenuButton`, `Gtk.ActionBar`, `Gtk.FlowBox`, `Gtk.InfoBar` and the app chooser and print dialogs answer `null`, or that nothing is selected or shown.
