---
__default__: patch
---

A `GtkTextView` with many widgets in its `overlay` scrolls faster, because GTKX asks each for its `position` once in a frame. With Glitter, the widgets in its text now keep getting clicks, scrolls and drops.
