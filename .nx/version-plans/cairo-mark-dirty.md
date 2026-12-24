---
__default__: patch
---

`markDirty()` and `markDirtyRectangle()` on a Cairo surface no longer abort the app after another drawing used the surface as its source.
