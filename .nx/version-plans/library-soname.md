---
__default__: patch
---

Generated bindings now load a library that a GIR or typelib names by a path in a system library directory, as Astal's typelibs do, by the file's soname, so an app built on one distribution finds the library on another or in a Flatpak.
