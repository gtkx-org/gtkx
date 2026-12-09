---
__default__: patch
---

`npm install` without a lockfile no longer deletes `react` and the GTKX packages after codegen, and codegen keeps the `@gtkx/gi` links of a project whose `node_modules` another project reaches through a symlink.
