---
__default__: minor
---

Under `future: { v3ControlledRestore: true }`, a prop GTKX writes no longer reaches application handlers through the other properties of the same object: writing `active` on a `GtkSwitch` no longer calls `onNotifyState`, `selected` on a `GtkDropDown` no longer calls `onNotifySelectedItem`, `visibleChildName` on a `GtkStack` no longer calls `onNotifyVisibleChild`, and `activeName` on an `AdwToggleGroup` no longer calls `onNotifyActive`. Notifications from other objects are unchanged, and without the flag nothing changes.
