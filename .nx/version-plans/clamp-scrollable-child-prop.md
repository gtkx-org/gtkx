---
__default__: patch
---

`AdwClampScrollable` now throws for a `child` prop that is not `GtkScrollable`, as it does for such a child element, instead of logging GObject criticals.
