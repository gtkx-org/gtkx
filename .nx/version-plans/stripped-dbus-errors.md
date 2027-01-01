---
__default__: patch
---

`Gio.DBusError.stripRemoteError()` removes the D-Bus error name from `error.message` again. An object exported with `Gio.exportDBusObject` or `useDBusObject` sends the name of a thrown D-Bus error once.
