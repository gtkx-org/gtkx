---
__default__: patch
---

Elements and constructors of objects that their library cannot create without a construct-only prop, such as `swipeable` on `AdwSwipeTracker`, now require that prop in their types, and the elements throw when it is missing instead of crashing the process.
