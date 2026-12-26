---
__default__: patch
---

With `v3UseGlitter`, `@gtkx/testing` finds a `GtkDropDown` by its `accessibleLabel`, and `toHaveAccessibleDescription` reads a widget's own description when its `described-by` target has none, as a screen reader does there.
