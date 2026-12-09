---
__default__: patch
---

When the application process dies from a signal, such as `SIGSEGV`, `gtkx dev` now names the signal before it stops with the signal's status. A process that dies while `gtkx dev` restarts it is started again instead of ending the session.
