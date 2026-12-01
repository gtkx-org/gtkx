---
__default__: minor
---

`future.v3ControlledRestore` also controls `text` on text buffers such as `GtkTextBuffer` and `GtkSourceBuffer`: after each edit the user makes, GTKX restores the rendered text unless a handler renders the new text. The buffer keeps its undo history: the text GTKX writes back after an edit is recorded as an edit of its own instead of clearing the history. Text the app renders on its own still replaces the history.
