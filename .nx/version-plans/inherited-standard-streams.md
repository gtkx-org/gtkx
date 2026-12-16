---
__default__: patch
---

On Node, programs started through GLib or GIO, such as a `Gio.Subprocess` without pipe flags, now write to the app's standard output and error instead of closed streams.
