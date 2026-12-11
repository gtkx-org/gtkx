---
__default__: minor
---

`GLib.Bytes`, `GdkPixbuf.Pixbuf` and `Gdk.Texture` now count the memory they hold toward garbage collection, so dropped images and buffers are freed as an app creates new ones instead of piling up until a later collection.
