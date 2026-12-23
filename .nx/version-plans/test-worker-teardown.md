---
__default__: patch
---

The next test run, `gtkx dev` or `gtkx cleanup` ends the processes that a killed test worker left on its display and removes the display's directory. A test run that finishes on a busy machine no longer leaves displays behind.
