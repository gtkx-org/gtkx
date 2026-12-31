---
__default__: patch
---

A failed submit in `@gtkx/forms` no longer selects the text of the invalid row, and leaves the focus where it is while that row is hidden. Screen readers no longer call a row valid before it has failed validation.
