---
__default__: patch
---

`GLib.parseDebugString`, `Gtk.PadController.setActionEntries` and the other calls that take an array of records JavaScript can neither create nor obtain are no longer generated, because they could only be given an empty array and did nothing.
