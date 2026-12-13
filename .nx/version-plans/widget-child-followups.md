---
__default__: patch
---

Adding content back to a `GtkMenuButton` no longer logs a GTK critical, and `GtkComboBox` and `GtkShortcutsWindow` now refuse the `child` and `titlebar` props that GTK cannot replace without criticals.
