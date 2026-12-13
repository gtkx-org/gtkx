---
__default__: patch
---

Props whose write refuses `null`, such as `label` on `GtkLabel` or `selectedPage` on `AdwTabView`, no longer accept it in their types, and `null` given to any property or constructor prop that refuses it, including a text view's `buffer` at construction, now throws a `TypeError` before reaching the library.
