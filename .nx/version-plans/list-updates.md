---
__default__: patch
---

A `ListView` or `ColumnView` no longer crashes when its `sections` change and move in the same update. Filtering a long list no longer freezes the window, and in development the rows an update removes are freed.
