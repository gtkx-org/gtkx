---
__default__: patch
---

A full restart under `gtkx dev` now quits the application first, so effect cleanups run; `gtkx dev` names the signal when the application dies from one, and no longer prints duplicate watch and type registration errors around restarts.
