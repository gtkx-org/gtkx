---
__default__: patch
---

`GLib.Source.new`, `GObject.typeRegisterStatic`, the methods of `GLib.Mutex` and the other calls that require a record JavaScript can neither create nor obtain are no longer generated, because no application could call them.
