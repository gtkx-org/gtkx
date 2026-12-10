---
__default__: patch
---

A `GtkNotebook` now stays allocated until every pages model read from it is released, including the one GTKX reads for `page` and `defaultPage`.
