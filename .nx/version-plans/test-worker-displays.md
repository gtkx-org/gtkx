---
__default__: patch
---

A test run, `gtkx dev` or `gtkx cleanup` now ends the display and the processes that a killed test worker left behind, and no longer stops the displays of a run in another container or sandbox that shares its temporary directory.
