---
__default__: patch
---

`gtkx build` writes the native addon and Glitter only beside a bundle that loads GTKX, so the output of a plain helper script is much smaller. A built app now adds its directory to `GSETTINGS_SCHEMA_DIR` once.
