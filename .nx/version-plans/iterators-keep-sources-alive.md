---
__default__: patch
---

An iterator or other pointer-holding record that a call returns or fills, such as a `Gtk.TextIter` or `Gtk.BitsetIter`, now keeps the object and records it came from alive while it is reachable, and a record read through a pointer field keeps its parent alive.
