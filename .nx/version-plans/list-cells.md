---
__default__: patch
---

`ListView`, `GridView`, `ColumnView` and `DropDown` now call a new `renderItem` only with the new items. `DropDown` and `ComboRow` mount their popup rows when the popup first opens, and a window with a list or drop-down is no longer built twice in a transition.
