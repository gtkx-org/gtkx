---
__default__: patch
---

Elements of registered application, window and dialog subclasses now run or present as their parent's element does. A child stays mounted when the number of its siblings changes to or from one. The `component` that `elements.config` names for a type now also applies to the elements of registered subclasses.
