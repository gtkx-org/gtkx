---
__default__: patch
---

Interrupting `gtkx build` or `gtkx deploy` now restores the previous output, and interrupting `gtkx dev` while the app starts leaves nothing in the temporary directory. A deploy can now reuse an output directory that an earlier deploy failed to restore.
