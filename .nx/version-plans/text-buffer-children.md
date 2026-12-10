---
__default__: patch
---

A `GtkTextBuffer` that renders its text as children no longer duplicates what the user types, keeps the text it renders out of the undo history, and, like the `text` prop, writes only the characters that changed.
