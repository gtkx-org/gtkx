---
__default__: patch
---

The native addon is built against Glitter 50.26, in which a list focused before its first size stays where it is, a closing popover gives the focus back, and `newFromStreamAtScaleAsync()` and `saveToStreamvAsync()` of `GdkPixbuf.Pixbuf` return promises, under `v3UseGlitter`.
