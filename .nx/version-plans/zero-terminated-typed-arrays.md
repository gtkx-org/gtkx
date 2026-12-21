---
__default__: patch
---

A typed array passed where C reads up to a zero element, such as to `GLib.Variant.newBytestring`, now ends where the typed array does.
