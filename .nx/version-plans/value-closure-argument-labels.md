---
__default__: patch
---

A wrong argument for a `GObject.Value` or `GObject.Closure` parameter, for a virtual function called on the parent class, or for `GObject.Value.setBoxed` now throws an error of the same class that names the function and the parameter.
