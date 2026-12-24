---
__default__: patch
---

`gtkx dev` accepts every name that a CommonJS package such as `asn1` exports, as `gtkx build` and Vitest do. Outside `src` and `po`, it no longer follows links to directories outside the project, such as `/run` from a Flatpak build directory. A lazy page that you save while it loads opens with the saved code.
