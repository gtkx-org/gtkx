---
__default__: patch
---

While the application quits, a callback can use an object it has just read, and `vfuncDispose` finds the objects in the instance's public fields. An exception from such a callback no longer hides the error that ended the application.
