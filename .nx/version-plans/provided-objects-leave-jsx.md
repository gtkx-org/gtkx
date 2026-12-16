---
__default__: patch
---

Objects that only their library creates, such as `GtkSettings` and `GtkDragIcon`, no longer have JSX elements, so TypeScript rejects rendering one.
