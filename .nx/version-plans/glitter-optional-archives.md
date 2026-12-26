---
__default__: minor
---

Under `v3UseGlitter`, `GtkSource-5`, `Vte-3.91` and `Shumate-1.0` come from Glitter 50.30, whose VTE supports only UTF-8, when `libraries` has them or a library that includes them. `getMarkAttributes()`, `searchGetRegex()`, `getUserShell()`, `getTileFinish()`, `getTileAsync()` and the arguments of `hyperlink-hover-uri-changed` can now be `null` in the types.
