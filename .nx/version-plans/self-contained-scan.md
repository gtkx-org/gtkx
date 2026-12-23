---
__default__: patch
---

`gtkx build` takes much less time to check that a large bundle is self-contained, and refuses a bundle in which a CommonJS module requires a package that the build left out.
