---
__default__: patch
---

A controlled `text` write now keeps the cursor and selection on the characters around them, so an entry that formats as the user types keeps the typed order, entries and entry rows keep a selection's direction, and `onNotifyCursorPosition` runs only when the write moves the cursor.
