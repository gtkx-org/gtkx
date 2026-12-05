---
__default__: patch
---

`announce()` does nothing under GTK's test accessibility backend, which GTKX's test environment uses, instead of crashing the Vitest worker when the announcing widget has focus.
