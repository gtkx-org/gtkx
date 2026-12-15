---
__default__: patch
---

An object of another class, a handle of another name or an array of the wrong length or kind, passed to a function or returned from a callback, now throws a `TypeError` or `RangeError` that names the parameter or the callback instead of a plain `Error` or a native argument index.
