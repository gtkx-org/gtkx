---
__default__: patch
---

`GtkTextTag` children stay on their own text when lines are added or removed before them, and a nested tag wins over the one around it from the first render. Typing in a buffer with thousands of tags, and dropping its first lines, is faster.
