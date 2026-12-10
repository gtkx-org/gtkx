---
__default__: patch
---

Under `future.v3ControlledRestore`, a text buffer with a controlled `text` now reads its whole text only after something other than GTKX changed it, instead of on every render.
