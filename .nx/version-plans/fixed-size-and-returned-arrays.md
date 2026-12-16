---
__default__: minor
---

Functions that take or return an array of a fixed size, or return an array with its length, are now bound where GIR leaves them a pointer to one value, such as `GLib.unicodeCanonicalDecomposition` and `HarfBuzz.fontGetVarCoordsDesign`.
