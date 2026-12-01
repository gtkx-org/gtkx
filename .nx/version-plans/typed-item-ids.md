---
__default__: minor
---

`ListView`, `GridView`, `ColumnView`, `DropDown` and `ComboRow` can type item ids. Items typed `ListItem<T, I>`, with `I` a union of ids, make `selectedId`, `selectedIds`, `expandedIds` and their handlers use that union instead of `string`. Ids stay plain strings where the items do not narrow them.
