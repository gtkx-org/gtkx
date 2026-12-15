---
__default__: patch
---

`GArray` output arguments that GTKX allocates for the call are typed as arrays without `| null`, because they are always arrays: `GstAnalytics.RelationMeta.exist()` returns `[boolean, number[]]`. Code that checks them for `null` still compiles.
