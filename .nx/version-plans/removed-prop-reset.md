---
__default__: patch
---

Removing a prop now gives its property the default it declares, `null` included, so an image loses its `paintable` and a button its `label`, while props whose setter refuses null or whose class fills them with an object of its own keep their last value.
