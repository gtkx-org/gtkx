---
__default__: patch
---

GTKX now keeps and releases native values as their ownership in the library's API says, including the records, strings and arrays a call fills or returns, the elements of arrays and hash tables given to C, the closures and param specs a function returns, and the callbacks of a call that failed.
