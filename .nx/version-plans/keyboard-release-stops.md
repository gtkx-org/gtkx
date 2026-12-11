---
__default__: patch
---

`userEvent.keyboard` now stops a key's release at the key controller that handled its press, as GTK does, so an ancestor no longer sees the release of a key a child took.
