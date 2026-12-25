---
__default__: patch
---

One undo in a text buffer takes back an edit together with the text a handler renders for it, such as uppercased input, and one redo brings both back. That text no longer clears the undo history, or blocks undo under `future.v3ControlledRestore`.
