---
__default__: patch
---

Layout child elements such as `GtkGridLayoutChild` now configure the layout child of any widget whose layout manager creates one, including a `GtkLayoutChild` subclass registered with `registerClass`.
