---
__default__: patch
---

The compile cache of a GTKX app no longer grows with every AppImage start, update or rebuild, and `gtkx dev` and `gtkx build` no longer add entries for `gtkx.config.ts` each time. `gtkx cleanup` now removes the whole compile cache of the CLI.
