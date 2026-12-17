---
__default__: patch
---

An argument, callback result or signal value of the wrong type or length now throws a `TypeError` or `RangeError` that names the function, callback or signal and the parameter, where some threw a plain `Error` without either.
