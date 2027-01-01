---
__default__: patch
---

`GObject.Value.getBoxed()` and `setBoxed()` now take string arrays, and a native object whose `toString` needs arguments can be used in a template literal. A production build no longer warns about `Gdk.MemoryTexture` when the app reads a `Gdk.Texture`.
