---
__default__: patch
---

Elements that crashed the process or logged GTK criticals now throw: a `GtkFlowBoxChild` outside a `GtkFlowBox`, a child of a `GtkEmojiChooser` or `GtkPopoverMenu`, a window created by type name inside another widget, `titlebar` or `child` on an `AdwWindow`, `prefix` or `suffix` on a row that places neither, and a `child` of `AdwClampScrollable` that does not scroll. Removing `defaultResponse` from an `AdwAlertDialog` now keeps the response instead of crashing.
