---
__default__: patch
---

A value passed where a `GType` is expected must now be 0 or the id of a type GLib has registered, and any other value throws before GLib sees it. Code that computes a `GType` arithmetically instead of taking it from a class, `typeFromName` or a GLib call will now throw.
