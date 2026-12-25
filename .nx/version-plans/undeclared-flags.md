---
__default__: patch
---

Flags arguments accept bits their type does not declare, such as `Vte.SPAWN_NO_PARENT_ENVV`, and a wrong enum argument, also one given to `emit`, throws an error that names the enum and the value. `GLib.KeyFile.loadFromData` and `Gst.Buffer.copyRegion` take `-1` for all the data.
