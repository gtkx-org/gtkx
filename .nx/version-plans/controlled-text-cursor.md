---
__default__: patch
---

A controlled `text` write now keeps the cursor and selection on the characters around them, so an entry that formats as the user types keeps the typed order. A text buffer writes only the parts that changed, however far apart, so a selection and tags between them stay, and reads its text only after something other than GTKX changed it.
