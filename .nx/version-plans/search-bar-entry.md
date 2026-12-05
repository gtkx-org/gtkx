---
__default__: minor
---

`GtkSearchBar` takes an `entry` prop naming the entry it drives, as `connectEntry` does, for an entry placed deeper than the bar's direct child. `null`, or removing the prop, disconnects it, and `connectEntry(null)` no longer throws.
