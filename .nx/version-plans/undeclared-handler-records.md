---
__default__: patch
---

A handler connected through `GObject.undeclared` now changes the record its signal passes by reference, as a declared handler does, instead of a copy.
