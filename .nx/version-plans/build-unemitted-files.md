---
__default__: patch
---

`gtkx build` now fails when bundled code loads a file beside its own module that the build does not emit, such as the worker script that a pool like piscina starts, or a file the app reads through `new URL("./data.json", import.meta.url)`. The error names the module that loads the file, instead of the built app crashing the first time that code runs.
