---
__default__: minor
---

A `GtkSettings` element now throws, because GTK only reads the settings object it creates for the display: set the properties of `Gtk.Settings.getDefault()` in an effect instead. An `AdwStyleManager` element that GTKX would construct, rather than adopt through the `styleManager` prop of `AdwApplication`, now logs a warning in development, and the new `future.v3StyleManagerElementErrors` flag makes it throw, as it will in GTKX 3.
