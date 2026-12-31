---
__default__: patch
---

A `GtkDropDown` or `AdwComboRow` that gets another `model` from one of its own handlers, for example inside `flushSync`, now takes it once the handlers that are running have returned.
