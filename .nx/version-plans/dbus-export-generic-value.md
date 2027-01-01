---
__default__: patch
---

`Gio.exportDBusObject` now accepts a property whose value comes from a generic call with a callback. As before 2.16.0, `new GLib.Variant()` accepts such a call inside an array or object when its type string is not a literal.
