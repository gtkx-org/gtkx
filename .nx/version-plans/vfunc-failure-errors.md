---
__default__: patch
---

An operation no longer stays pending or ends the app when a virtual function that can fail, such as `vfuncGetValue` of a `Gdk.ContentProvider`, returns `false` without throwing. Its caller now gets an error.
