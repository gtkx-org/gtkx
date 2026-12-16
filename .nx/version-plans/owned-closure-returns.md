---
__default__: patch
---

A floating closure that a function returns with ownership, or that a `GValue` holds, is now sunk when it reaches JavaScript, as one returned without ownership already is.
