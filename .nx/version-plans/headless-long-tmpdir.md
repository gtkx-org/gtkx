---
__default__: patch
---

The headless display of tests and `gtkx dev --headless` now starts when `TMPDIR` has a long path: its runtime directory then goes to `/tmp`, where crash recovery and `gtkx cleanup` also look.
