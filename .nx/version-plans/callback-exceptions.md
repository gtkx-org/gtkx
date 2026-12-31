---
__default__: patch
---

An exception in a virtual function or callback is now printed at once and leaves the function's outputs empty, and one thrown inside a nested main loop is reported immediately. `GLib.MainContext.iteration()` no longer throws what its callbacks threw: they are uncaught exceptions, as in any other main loop.
