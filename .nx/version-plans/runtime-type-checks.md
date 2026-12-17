---
__default__: patch
---

GTKX no longer checks at run time for values that the TypeScript types exclude, such as a number given for an array or a callback, and the types of `registerClass` and `withSignals` now reject a class that does not extend a GObject class and a signal name with an upper-case letter.
