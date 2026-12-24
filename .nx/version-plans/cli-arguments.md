---
__default__: patch
---

`gtkx deploy` builds every package named by repeated `--target` and `--arch` options, and `gtkx` commands stop with an error on an argument they do not take. An error in `gtkx.config.ts` is reported with its file and line.
