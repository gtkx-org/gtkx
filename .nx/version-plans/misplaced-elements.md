---
__default__: patch
---

A `GtkFlowBoxChild` outside a `GtkFlowBox`, and a child of a `GtkEmojiChooser`, `GtkPopoverMenu` or `GtkShortcutsWindow`, now throw an error instead of crashing the process or logging GTK criticals; the props of those three widgets leave `children` out.
