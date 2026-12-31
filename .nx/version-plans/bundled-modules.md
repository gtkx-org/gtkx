---
__default__: minor
---

`gtkx build` bundles the file of a package that Node.js loads and ships the files that a dependency loads with `new URL("…", import.meta.url)`. The bundle no longer contains the path of your project.
