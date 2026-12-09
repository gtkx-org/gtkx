---
__default__: minor
---

The new `useListModel` and `useItemFactory` hooks turn an array into a GTK list model and render a list view's cells with React. `ListItemFactory` now paints its rows in the first frame, holds less than half the memory per cell, and takes `shouldRecycle`.
