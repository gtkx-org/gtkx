---
__default__: patch
---

Under `gtkx dev` and Vitest, workers and forked children can import everything that a CommonJS package such as `asn1` exports, as they can after `gtkx build`.
