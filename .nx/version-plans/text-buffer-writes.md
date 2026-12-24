---
__default__: patch
---

A render that rewrites the text children of a `GtkTextBuffer` keeps the cursor and the selection, as the `text` prop does. Typing in a buffer whose `text` prop includes text that a tag hides no longer clears the undo history or removes images.
