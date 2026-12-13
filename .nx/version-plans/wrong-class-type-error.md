---
__default__: patch
---

Passing a value of the wrong class to a method, a constructor, a property setter or a record field, such as a `Gio.Menu` to `label.setMnemonicWidget()`, now throws a `TypeError`, as writing the property by name already did, instead of a plain `Error`, and a number a virtual function returns that its type cannot hold throws a `RangeError`.
