---
__default__: patch
---

A record that a library lends through a pointer to `const`, as a field, a return value or a callback argument, is now read-only, and so are the records it embeds; to change its values, copy them into a record you create.
