---
__default__: patch
---

`onSelectionChanged` runs when collapsing a tree row clears the selection inside it, and when `selectedIds` changes to an item that is missing or inside a collapsed row. `DropDown` and `ComboRow` report the item they show when `selectedId` changes to a missing one. The keyboard focus stays inside a tree branch that moves.
