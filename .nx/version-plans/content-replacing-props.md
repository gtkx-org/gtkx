---
__default__: patch
---

A widget passed as the `child` or `content` prop of a widget that builds its own content, such as `AdwPreferencesDialog`, `AdwAlertDialog` or `AdwActionRow`, now warns in development and throws under `future.v3ChildPlacementErrors`, as a child shown in place of that content does.
