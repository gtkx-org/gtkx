---
__default__: patch
---

`userEvent.type` now commits each character as an input method commits a typed key, so a key typed over a selection replaces it as a key press does, and a controlled search entry no longer sees an empty text first.
