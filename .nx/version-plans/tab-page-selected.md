---
__default__: minor
---

More GTK relations can be set from JSX. `AdwTabPage` takes a `selected` prop, so the selected tab can follow React state. `GtkSearchBar` takes an `entry` prop for an entry placed deeper than its direct child. `GtkEventControllerKey` takes a `GtkIMContext` element, such as `GtkIMMulticontext`, as its child and uses it as its input method. `GtkMediaFile` can be rendered, for example as the `mediaStream` of a `GtkVideo`, so its `playing`, `muted` and `volume` follow props. A construct-only prop given a value equal to the one applied, such as a new `Gio.File` for the same file, no longer throws. A `GtkSettings` element now throws, because GTK only reads the settings object it creates for the display: set the properties of `Gtk.Settings.getDefault()` in an effect instead.
