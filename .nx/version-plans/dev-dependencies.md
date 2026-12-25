---
__default__: patch
---

`gtkx dev` accepts every name that a CommonJS package exports, and no longer follows links to directories outside the project, such as `/run` from a Flatpak build directory. It and Vitest use the settings schema that your app imports through a path alias or a workspace package, not an unused one with the same ID.
