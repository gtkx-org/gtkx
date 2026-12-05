---
__default__: patch
---

Posting a GTKX object, boxed value or other native wrapper to a worker, or structured-cloning it, now throws a `DataCloneError` where the object is posted, instead of delivering an empty object. Post plain data, such as a file's path or the bytes of a `GLib.Bytes`, instead.
