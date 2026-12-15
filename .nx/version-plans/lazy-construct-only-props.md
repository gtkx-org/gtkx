---
__default__: patch
---

A page element such as `<GtkStackPage>` now throws for a prop it does not take even when it has no children, including its `child` and the other construct-only props its container sets, which point to its children, instead of dropping the prop.
