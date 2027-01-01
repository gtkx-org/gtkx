---
__default__: patch
---

An element read from a `GstSdp` message or media keeps its values when the message or media changes. Reading an element that does not exist gives `null`, and removing or replacing one returns `SDPResult.EINVAL`.
