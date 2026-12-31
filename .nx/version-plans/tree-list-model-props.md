---
__default__: minor
---

`GtkTreeListModel` takes its root model and the function that returns the children of an item as props, `model` and `createFunc`. Without them, the element was always empty.
