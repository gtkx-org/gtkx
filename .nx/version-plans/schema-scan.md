---
__default__: patch
---

`gtkx dev` no longer freezes the app at each save in a project folder with many files. Codegen, `gtkx build` and Vitest no longer fail on a file nothing imports that does not parse, or that imports a missing settings schema or a differing copy of one.
