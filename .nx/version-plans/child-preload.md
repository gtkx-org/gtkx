---
__default__: patch
---

Under `gtkx dev` and Vitest, workers and forked children can import `virtual:gtkx-config`, files with `?raw`, `?url` and `?inline`, and everything that a CommonJS package such as `asn1` exports. Both also find the fonts that workspace packages and installed component libraries import with `?font`.
