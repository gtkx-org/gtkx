---
__default__: minor
---

A callback that a library calls later, such as one given to `GLib.timeoutAdd` or the progress callback of `Gio.File.copyAsync`, now reads the `AsyncLocalStorage` values of the call that passed it. Signal handlers read those of the emission.
