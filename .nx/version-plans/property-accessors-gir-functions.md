---
__default__: patch
---

A generated class's property accessor calls the getter or setter that GIR names for the property when its type matches the property's, so `label.text = s` costs what `label.setText(s)` costs and throws where the method throws. It calls the declaring class's function even when a subclass defines a method of the same name. Interface properties, and properties without such a function, with a setter of another type, or whose setter refuses the `null` the property accepts, are still read and written through GObject.
