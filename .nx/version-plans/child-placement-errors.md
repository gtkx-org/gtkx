---
__default__: minor
---

A child or prop that places a widget where its library does not support it, such as a list box row outside a `GtkListBox` or a child that would replace the content of an `AdwPreferencesDialog`, now logs a warning in development, and the new `future.v3ChildPlacementErrors` flag makes it throw, as it will in GTKX 3.
