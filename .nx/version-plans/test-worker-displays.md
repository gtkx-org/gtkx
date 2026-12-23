---
__default__: patch
---

A test run, `gtkx dev` or `gtkx cleanup` no longer stops the headless displays of a run in another container or sandbox that shares its temporary directory. The session bus of a test worker or `gtkx dev --headless` has a desktop's limits, and a test worker's standard input is `/dev/null`.
