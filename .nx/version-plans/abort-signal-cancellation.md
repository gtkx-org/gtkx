---
__default__: minor
---

Promise-returning methods now take an `AbortSignal` wherever they take a `Gio.Cancellable`, as `fetch` does: aborting it cancels the operation and rejects the promise with the signal's reason.
