---
__default__: patch
---

A child that a window or dialog building its own content, such as `AdwPreferencesDialog`, would show in place of that content now warns in development and throws under `future.v3ChildPlacementErrors`, and a child of `AdwMessageDialog` becomes its extra child instead of crashing the process.
