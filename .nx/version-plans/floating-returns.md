---
__default__: patch
---

`GtkSource.SearchContext.forwardAsync` and `backwardAsync` resolve to `[found, matchStart, matchEnd, hasWrappedAround]`, so a search that finds nothing no longer looks like a match whose iterators crash the process when used; code that destructures the old result must skip the new first value. Objects that a C function returns with a floating reference, such as those from `Gtk.Adjustment.new`, `Gst.ElementFactory.make` and `Gst.parseLaunch`, are freed once JavaScript no longer holds them, as objects made with `new` are, so keep a reference to a pipeline for as long as it should play. Animations from `Adw.TimedAnimation.new` and `Adw.SpringAnimation.new` are freed the same way, and `Wp.Metadata.find` no longer frees the type name WirePlumber keeps.
