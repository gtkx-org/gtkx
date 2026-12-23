---
__default__: patch
---

Workers and forked children can now import `virtual:gtkx-config` and files with `?raw`, `?url` and `?inline` under `gtkx dev` and Vitest, and `gtkx dev` restarts the app when you edit a file that only a forked child loaded.
