---
__default__: patch
---

Every element whose props are all construct-only, such as `GdkCursor`, `GFileIcon` or `GtkStringList`, now builds a new object when a prop changes instead of throwing, and an object prop counts as changed only when its content does.
