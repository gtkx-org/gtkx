---
__default__: patch
---

A full restart under `gtkx dev` now quits the application before it starts it again, as stopping `gtkx dev` does, so the application's children unmount and their effect cleanups run. An application that has not stopped 5 seconds after a restart begins is ended, so a cleanup that never returns no longer stalls `gtkx dev`.
