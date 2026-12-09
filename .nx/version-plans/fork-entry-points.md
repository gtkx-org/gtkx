---
__default__: minor
---

`gtkx build` bundles the entry of a child process that the app starts with `fork(new URL("./child.ts", import.meta.url))`, as it bundles workers, so the built app can run it. `gtkx dev`, Vitest and `gtkx storybook` load a worker or child process named by the `.js` name of its TypeScript source, as `gtkx build` does, so a component library can write `new Worker(new URL("./worker.js", import.meta.url))` and load the worker both from its sources and from its built package.
