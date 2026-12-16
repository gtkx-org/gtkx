---
__default__: patch
---

`GLib.Variant.newObjectPath` and `GLib.Variant.newSignature` now throw for a string that is not a valid GVariant object path or type signature instead of letting GLib log a critical and returning `null`.
