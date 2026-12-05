---
__default__: minor
---

`GtkSource.SearchContext.forwardAsync` and `backwardAsync` resolve to `[found, matchStart, matchEnd, hasWrappedAround]`, so a search that finds nothing no longer looks like a match whose iterators crash the process when used. Code that destructures the old three-value result must skip the new first value. Animations from `Adw.TimedAnimation.new` and `Adw.SpringAnimation.new` are freed once nothing refers to them, and `Wp.Metadata.find` no longer frees the type name WirePlumber keeps, which corrupted the heap from the second lookup of a key.
