---
__default__: patch
---

Lower the CPU cost of every native call, such as those that draw a snapshot of thousands of color tiles. A method called on an object that only JavaScript references, such as a `Gtk.Snapshot`, gains the most. A `vfuncFinalize` override that uses its instance while the application quits no longer makes GLib log criticals.
