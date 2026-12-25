---
__default__: minor
---

With the new `future.v3ProvidedObjectErrors` flag, the elements that construct an object that has an effect only when its library creates it, such as `GtkTooltip` and `GtkSourceHover`, throw and leave the types. Without it, GTKX logs a warning in development.
