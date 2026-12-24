---
__default__: minor
---

With the new `future.v3AsyncVfuncs` flag, one method that returns a promise implements an asynchronous virtual method, such as `vfuncAcquireAsync(signal)` of a `Gio.Permission`. A rejection is the operation's error, and the signal aborts when the caller cancels.
