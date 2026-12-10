---
__default__: patch
---

HarfBuzz functions that fill an array you allocate, such as `otNameGetUtf8` and `otVarGetAxisInfos`, now take the array's capacity as an argument and return the number of items written, instead of always throwing.
