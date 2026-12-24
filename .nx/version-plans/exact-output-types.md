---
__default__: minor
---

Number, boolean and enumeration outputs of calls, such as `Gtk.TextView.getVisibleOffset()`, are no longer typed `| null`. The new `future.v3ExactOutputTypes` flag types an output that is `null` after a `false` result as `T | null`, and `GLibUnix.openPipe` returns its descriptors.
