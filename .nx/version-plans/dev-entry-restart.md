---
__default__: patch
---

Saving an entry module that declares components under `gtkx dev` now restarts the application without evaluating the entry again. The extra evaluation rendered the application a second time, which printed `Failed to register` before the restart.
