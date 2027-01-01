---
__default__: patch
---

`gtkx build` now builds a component library whose `tsconfig.json`, or a configuration that it extends, uses `${configDir}` in `files`, `paths`, `typeRoots` or `exclude`. Builds of an incremental or composite library no longer add files to `.gtkx`.
