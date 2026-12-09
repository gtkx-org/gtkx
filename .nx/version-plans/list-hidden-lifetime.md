---
__default__: patch
---

A `ListView`, `GridView` or `ColumnView` that `Activity` or `Suspense` hides keeps its rows, their state and its scroll position when it is shown again. The views no longer call `onSelectionChanged([])` while their items are empty, loading or filtered to nothing, so a selection restored at startup is selected once its item arrives; an app that stored the empty selection reported at mount now receives nothing until the items load. A row, cell or section header whose content suspends stays empty until it resolves, instead of looping until React throws "Maximum update depth exceeded".
