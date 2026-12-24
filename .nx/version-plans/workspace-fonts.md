---
__default__: patch
---

`gtkx dev` and Vitest now find the fonts that workspace packages and installed component libraries import with `?font`. An app that used such a package stopped at startup, although `gtkx build` bundled its fonts.
