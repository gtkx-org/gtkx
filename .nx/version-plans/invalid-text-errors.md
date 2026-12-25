---
__default__: minor
---

The new `future.v3InvalidTextErrors` flag makes a string from a native library that is not valid UTF-8, such as the path of a file named in Latin-1, throw instead of reading with replacement characters. Development builds warn without it.
