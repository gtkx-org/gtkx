---
__default__: minor
---

The new `future.v3ClosedReplyDescriptors` flag closes the file descriptors that a method exported with `Gio.exportDBusObject` returns once the reply is sent. Without it they stay open until garbage collection.
