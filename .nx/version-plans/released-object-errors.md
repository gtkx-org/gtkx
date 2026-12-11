---
__default__: patch
---

Using an object that GTKX released as the application quit, such as from a `destroy` handler during shutdown, now throws an error that says the object was released because the application is quitting, whether the code calls a method, reads or writes a property or connects a signal.
