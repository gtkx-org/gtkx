---
__default__: patch
---

Passing something other than an array for an array argument, such as `Gtk.StringList.new(5)` or a `Set`, now throws a `TypeError` saying that an array is expected.
