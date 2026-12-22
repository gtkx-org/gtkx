---
__default__: patch
---

Removing a `GtkSourceView` no longer ends the app while its Vim command bar is open. `GtkSourceHover`, `GtkSourceGutter` and the other GtkSourceView elements that no view used now throw, with an error that says what to use.
