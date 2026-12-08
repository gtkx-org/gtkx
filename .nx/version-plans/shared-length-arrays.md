---
__default__: patch
---

A call that passes arrays which share one count, such as `Gtk.Accessible.updateState(states, values)` or `GLib.spawnAsyncWithPipesAndFds` with `sourceFds` and `targetFds`, now throws a `RangeError` when their lengths differ. A `null` array counts as an empty one. `Gck.Session.setPinAsync` now takes the old PIN's length from `oldPin` and no longer has an `nOldPin` argument. `GstAudio.dsdConvert` is no longer generated, because the GIR gives its data arrays no length.
