---
__default__: patch
---

A built app that receives `SIGINT`, `SIGTERM` or `SIGHUP` without a listener of its own now quits its application first, as `gtkx dev` does, so the application's children unmount and their effect cleanups run before the process ends with the signal.
