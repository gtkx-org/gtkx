---
__default__: patch
---

An object of another class, a handle of another name, an array of the wrong length or kind, or a hash table argument that is not a map, passed to a function or returned from a callback, now throws a `TypeError` or `RangeError` that names the parameter or the callback instead of a plain `Error`, a native argument index or no name at all.
