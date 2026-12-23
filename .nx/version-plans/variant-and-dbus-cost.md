---
__default__: patch
---

Packing and unpacking a `GLib.Variant` takes a fraction of the CPU time it took, and so does exporting several D-Bus objects or creating several proxies from the same introspection XML.
