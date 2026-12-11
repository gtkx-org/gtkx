---
__default__: patch
---

`GLib.IOChannel.readLineString` now types the terminator position it returns as `number`, since it is never `null`.
