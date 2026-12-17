---
__default__: minor
---

`ListItemFactory` and `useItemFactory` take an `itemClass`, which types each item, checks it, and keeps its class in a production build. A production build now warns, naming the class to reference, when a list hands out an item whose class the build dropped because only a type argument names it.
