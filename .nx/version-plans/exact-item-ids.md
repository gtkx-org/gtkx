---
__default__: minor
---

The new `future.v3ExactItemIds` flag makes TypeScript reject a `selectedId`, `selectedIds` or `expandedIds` that names no item, such as a misspelled one on `DropDown`, when the items' IDs have literal types.
