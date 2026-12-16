---
__default__: patch
---

A production build now warns, naming the class to reference, when `ListItemFactory`, `useItemFactory`, `useHeaderFactory` or `useListModelItems` hands out an item whose class the build dropped because only a type argument names it.
