---
__default__: minor
---

An object that only unreachable JavaScript still holds is now released within seconds, so keep a reference to a file monitor or D-Bus proxy whose signals you handle. Released objects are freed, and `GLib.idleAdd` callbacks run, while the app keeps updating.
