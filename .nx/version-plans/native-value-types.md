---
__default__: patch
---

`new GLib.Variant()` now accepts mapped tuples where a `Variant` is expected, and `useProperty` accepts list properties whose GIR names no element type, such as `addresses` of `NM.IPConfig`.
