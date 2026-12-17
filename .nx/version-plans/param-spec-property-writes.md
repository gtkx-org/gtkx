---
__default__: patch
---

Calls that logged a GLib critical and did nothing now throw: assigning a value GObject would refuse, such as `box.orientation = 99`, connecting to a signal name GLib does not accept, and emitting a signal without an argument it needs. `setProperty` builds its value from the property's type, so `null` clears object, boxed and string properties.
