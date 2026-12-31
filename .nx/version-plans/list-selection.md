---
__default__: patch
---

`ListView`, `GridView` and `ColumnView` now select the `selectedIds` that arrive together with a new `selectionMode`. With `future.v3ControlledRestore`, the arrow keys now move past a row whose selection the app refuses, and `selectedIds` rendered inside `startTransition` show once they commit. `userEvent.deselectOptions` now deselects the rows of a list in one change.
