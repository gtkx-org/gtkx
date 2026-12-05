---
__default__: patch
---

Bindings now generate for a library that declares a record named after one of its classes with a leading underscore, such as libical-glib's `ICalGLib._Geo` beside `ICalGLib.Geo`. Generation used to fail with "Identifier has already been declared", because the record took the name of the class's private implementation.
