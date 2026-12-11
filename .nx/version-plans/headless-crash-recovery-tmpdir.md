---
__default__: patch
---

When a Vitest configuration sets `TMPDIR` in `test.env`, a test worker killed by a signal now leaves its headless display where the next run, `gtkx dev` or `gtkx cleanup` reclaims it.
