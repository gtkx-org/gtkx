---
__default__: patch
---

A class whose method has the name of a property it inherits now keeps the property, as in GJS, so the `ModemManager` bindings compile and `signalsLocation` on a `ModemLocation` is a boolean.
