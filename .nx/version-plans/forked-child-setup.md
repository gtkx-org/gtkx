---
__default__: patch
---

`GLib.spawnAsync` and the other calls that run a setup function in the forked child, where JavaScript cannot run, now accept only `null` for it instead of crashing the child, and `GLib.SpawnChildSetupFunc` is no longer generated.
