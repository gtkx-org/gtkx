---
__default__: minor
---

`future.v3ControlledRestore` also controls `active` on `AdwSwitchRow`, `selected` on `AdwComboRow` and `AdwSidebar`, `value` on `AdwSpinRow`, `expanded` and `enableExpansion` on `AdwExpanderRow`, `visiblePageName` on `AdwPreferencesDialog`, and `position` on `GtkPaned`. A pane's `position` stays within the range its size allows: a position out of reach settles on the nearest one the pane accepts, and the pane returns to the rendered position once it has room.
