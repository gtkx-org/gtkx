---
__default__: patch
---

An Adwaita dialog keeps its content while it fades out. A `GtkDragSource` that unmounts during a drag still runs `onDragCancel` and `onDragEnd`, an unmounted `GtkMediaFile` stops playing, and removed drawing areas, custom filters and custom sorters are freed.
