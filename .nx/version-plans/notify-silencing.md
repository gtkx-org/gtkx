---
__default__: minor
---

Under `future: { v3ControlledRestore: true }`, a prop GTKX writes no longer reaches application handlers through the props that report the same state under another name: writing `active` on a `GtkSwitch` no longer calls `onNotifyState`, `selected` on a `GtkDropDown` or `AdwComboRow` no longer calls `onNotifySelectedItem`, `visibleChildName` on a `GtkStack` or `AdwViewStack` no longer calls `onNotifyVisibleChild`, and `activeName` on an `AdwToggleGroup` no longer calls `onNotifyActive`. Other changes a write causes, such as the `text` a lower `maxLength` truncates, are still reported, and without the flag nothing changes.
