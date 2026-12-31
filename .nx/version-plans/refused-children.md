---
__default__: patch
---

Text views, source views and entries with a buffer element are freed once they are removed. A layout child element keeps its props in a custom `Gtk.Widget` class, and messages about refused children suggest only props that take them.
