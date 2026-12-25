---
__default__: minor
---

With the new `future.v3ProvidedObjectErrors` flag, the elements that construct an object no source view uses, such as `GtkSourceHover` and `GtkSourceLanguage`, throw and leave the types. Without it, GTKX logs a warning in development.
