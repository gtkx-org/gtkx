---
__default__: minor
---

Every `Gio.ListModel` is now iterable with `for…of` and spread, and the new `useListModelItems(model, itemClass)` hook in `@gtkx/react` returns a model's items as an array and re-renders the component when they change.
