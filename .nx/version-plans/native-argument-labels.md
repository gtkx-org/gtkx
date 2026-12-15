---
__default__: patch
---

An object of another class, or an array of the wrong length or kind, such as a short array for a fixed-size parameter, now throws a `TypeError` or `RangeError` that names the function and the parameter instead of a plain `Error` or a native argument index.
