---
__default__: patch
---

Two items with the same key in `useListModel`, `useTreeListModel` or `useFlattenListModel` now each have a row of their own in a production build, and a row that moves among more than 4,096 rows is no longer in the list twice while the change is applied.
