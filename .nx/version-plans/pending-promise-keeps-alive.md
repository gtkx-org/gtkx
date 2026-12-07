---
__default__: patch
---

A pending promise from a GTKX method now keeps the Node process running until it settles, so an entry that awaits GIO work before it mounts its application no longer exits with code 13 in a production build. `quit()` still ends the process while such a promise is pending.
