---
__default__: patch
---

`setProperty` now builds the value from the property's own type, so it clears object, boxed, string, variant and param spec properties with `null`, converts a `GObject.Value` it is given, and throws a `TypeError` for a value of the wrong type.
