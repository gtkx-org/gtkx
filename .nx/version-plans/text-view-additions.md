---
__default__: minor
---

`GtkTextTag` elements with the same `name` in a buffer now share one native tag, so each of them styles its text. `GtkTextView` takes widgets to show over its text as `overlay`, and `GtkTextViewOverlayChild` gives each its `position`.
