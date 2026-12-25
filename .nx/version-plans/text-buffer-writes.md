---
__default__: patch
---

A render that rewrites the text children of a `GtkTextBuffer` keeps the cursor and the selection, and typing in a buffer with hidden text no longer clears the undo history. A long text no longer freezes the window as it mounts, and an editing `GtkEditableLabel` takes the keyboard focus.
