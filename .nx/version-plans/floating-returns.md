---
__default__: patch
---

Objects that a C function returns with a floating reference, such as those from `Gtk.Adjustment.new`, `Gst.ElementFactory.make` and `Gst.parseLaunch`, are now freed once JavaScript no longer holds them, as objects made with `new` already were. Keep a reference to a pipeline for as long as it should play.
