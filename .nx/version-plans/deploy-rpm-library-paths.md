---
__default__: patch
---

An RPM from `gtkx deploy` now requires a library that a GIR names by path through the soname in that file, instead of an unsatisfiable path, and warns about a path outside the system library directories or missing on the build machine.
