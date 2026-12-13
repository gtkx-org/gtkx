---
__default__: minor
---

A list box row outside a `GtkListBox`, and other elements placed where their library does not support them, now log a warning in development, and the new `future.v3ChildPlacementErrors` flag makes them throw, as they will in GTKX 3.
