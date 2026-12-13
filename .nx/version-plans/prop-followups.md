---
__default__: patch
---

Removing `idColumn` or `entryTextColumn` from a `GtkComboBox` no longer logs a GTK critical, and an `AdwMessageDialog` given a `child` without types throws instead of crashing the process.
