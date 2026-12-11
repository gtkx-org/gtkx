---
__default__: patch
---

Record fields that point to a GObject, an interface or a struct holding pointers, such as `Pango.Analysis.font`, are now read-only and no longer constructor props; pass such values through the functions of their library instead.
