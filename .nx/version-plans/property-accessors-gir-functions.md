---
__default__: patch
---

A generated property accessor calls the getter or setter that GIR names for the property when their types match, so `label.text = s` costs what `label.setText(s)` costs and throws where it throws. Numeric construct props, plain values passed where a `GObject.Value` is expected, and children inserted into containers that can only append, such as `AdwPreferencesGroup`, take fewer native calls.
