---
__default__: minor
---

`gtkx build` now bundles the entry of a child process that the app starts with `fork(new URL("./child.ts", import.meta.url))` or `fork(fileURLToPath(new URL("./child.ts", import.meta.url)))`, as it bundles workers, so the built and deployed app can run it.
