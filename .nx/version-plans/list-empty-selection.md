---
__default__: patch
---

`ListView`, `GridView` and `ColumnView` no longer call `onSelectionChanged([])` while their items are empty, still loading or filtered to nothing, so a selection restored at startup is selected once its item arrives. An app that stored the empty selection reported at mount now receives nothing until the items load.
