---
__default__: patch
---

The windows of a render that React discards are now destroyed and no longer keep the application running, and its widgets are freed. The rows that `GtkFlowBox` and `GtkListBox` create around plain children are freed too.
