---
__default__: patch
---

A new `onGetChildPosition` handler on a `GtkOverlay` now places its overlay children again, and a new `onOutput` handler on a `GtkSpinButton` or `AdwSpinRow` formats its value again, unless the user is editing its text.
