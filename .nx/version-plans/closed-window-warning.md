---
__default__: patch
---

The development warning for a window the user closed while the app still renders it no longer says that the window cannot be shown again. It now says that GTK destroyed the window, which can be shown again but no longer counts among the toplevel windows or its application's windows, and suggests rendering it with `visible` under `future.v3ControlledRestore` or handling `onCloseRequest`.
