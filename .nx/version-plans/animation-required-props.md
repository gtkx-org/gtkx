---
__default__: patch
---

Animation elements and constructors now require `target`, and `AdwSpringAnimation` requires `springParams`, in their types, and the elements throw when one is missing instead of logging a libadwaita critical.
