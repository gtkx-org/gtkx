---
__default__: patch
---

An app no longer crashes while a screen reader runs when a widget class overrides `vfuncGetAccessibleParent` and returns `null`. GTK then uses the parent widget.
