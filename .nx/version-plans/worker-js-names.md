---
__default__: minor
---

`gtkx dev`, Vitest and `gtkx storybook` now load a worker or forked child process named by the `.js` name of its TypeScript source, as `gtkx build` does, so a component library can write `new Worker(new URL("./worker.js", import.meta.url))` and load its worker from its sources and from the package `tsc` builds.
