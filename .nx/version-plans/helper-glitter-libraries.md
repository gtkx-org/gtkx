---
__default__: patch
---

With `v3UseGlitter`, `gtkx deploy` treats a helper command's own copy of Glitter as it treats the app's: it neither warns about its libraries nor requires them in an RPM package, names the copy in the package's notices, and leaves out its GIR files and typelibs.
