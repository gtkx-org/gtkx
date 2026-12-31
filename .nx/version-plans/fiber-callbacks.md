---
__default__: patch
---

A callback, signal handler or virtual function that a library calls on a fiber, as libdex does with the function passed to `Dex.Scheduler.spawn`, no longer ends the app: the call is skipped with a warning, and the library continues with an empty result or an error.
