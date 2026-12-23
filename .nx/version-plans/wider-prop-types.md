---
__default__: minor
---

The new `future.v3WiderPropTypes` flag types array props as `readonly`, so frozen arrays and `as const` tuples fit, and lets GType props, such as `itemType` on `GListStore`, take a class or an enumeration.
