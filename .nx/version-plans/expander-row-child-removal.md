---
__default__: patch
---

Removing a child of `AdwExpanderRow` that is not a list box row, such as a `GtkLabel`, removes the row the expander row wrapped it in. GTK logged `Tried to remove non-child` and kept that row, so the child stayed on screen, and moving such a child among the others left it in place.
