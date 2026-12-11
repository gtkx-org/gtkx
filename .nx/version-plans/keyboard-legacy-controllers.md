---
__default__: patch
---

`userEvent.keyboard` now delivers each key's press and release to the app's `GtkEventControllerLegacy` handlers as a `Gdk.KeyEvent`, in GTK's propagation order, as with real keys.
