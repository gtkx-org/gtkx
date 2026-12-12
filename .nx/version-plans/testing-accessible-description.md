---
__default__: patch
---

`toHaveAccessibleDescription` now reads the description GTK gives screen readers: a spin row's field takes the row's tooltip, and a label in `accessibleDescribedBy` contributes its own description or tooltip but not its text.
