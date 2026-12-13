---
__default__: patch
---

A `GtkFlowBoxChild` outside a `GtkFlowBox`, and a child of a `GtkEmojiChooser` or `GtkPopoverMenu`, now throw an error instead of crashing the process or logging GTK criticals; the props of those two widgets leave `children` out.
