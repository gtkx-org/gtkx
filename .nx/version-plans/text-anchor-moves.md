---
__default__: patch
---

Moving a keyed child of a `GtkTextBuffer`, such as a tag, before several `GtkTextChildAnchor` children no longer throws when the anchors keep their order.
