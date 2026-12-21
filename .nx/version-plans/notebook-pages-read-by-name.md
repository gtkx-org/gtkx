---
__default__: patch
---

A notebook's pages model read by name, as in `GObject.getProperty(notebook, "pages")`, now keeps its notebook alive, as the `pages` accessor does.
