---
__default__: patch
---

`<GstPlaySignalAdapter>` no longer types `play` as an element of an object the adapter owns, which always threw, so an app can declare `play` and construct the adapter with its `GstPlay` in a `create` element behavior.
