---
__default__: patch
---

Accessible names, descriptions and error messages in `@gtkx/testing` now follow a relation to a target in another window, such as a dialog or a window not yet shown, so `getByRole` with a `name` finds an entry labelled from there.
