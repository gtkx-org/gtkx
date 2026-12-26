---
__default__: patch
---

The compile cache of the `gtkx` command no longer grows without limit: it starts over once it holds 10,000 files. `gtkx cleanup` now also removes a cache that a running `gtkx` command writes to.
