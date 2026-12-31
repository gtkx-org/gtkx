---
__default__: minor
---

A proxy from `Gio.createDBusProxy` now has `getRemoteProperty`, which reads the current value of a property whose changes the service does not report, such as the position of a media player.
