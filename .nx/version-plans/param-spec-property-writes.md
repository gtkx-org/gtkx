---
__default__: patch
---

Assigning a value GObject would refuse for a property, such as `box.orientation = 99`, now throws a `RangeError` instead of logging a GLib critical and leaving the property unchanged.
