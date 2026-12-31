---
__default__: minor
---

`AdwToastOverlay`, `AdwPreferencesDialog` and `AdwPreferencesWindow` take `AdwToast` elements as children, so a toast can follow React state. Removing the element dismisses the toast without calling `onDismissed`, and `customTitle` takes an element.
