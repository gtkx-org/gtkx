---
__default__: patch
---

`OSTree.Repo.traverseReachableRefs()` is no longer bound, because the objects it found never reached the map you passed. Call `traverseCommit()` for each ref instead: it returns the map it fills.
