---
__default__: minor
---

Functions that fill or read an array of a size the caller gives are now bound where GIR marks that size as an output or leaves it untied, such as `GLib.unicharFullyDecompose` and `HarfBuzz.featureToString`.
