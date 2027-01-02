---
__default__: patch
---

A `Gst.TocEntry` now keeps its table of contents and its parent, so `getToc()` and `getParent()` no longer end the app when you do not keep the `Gst.Toc`.
