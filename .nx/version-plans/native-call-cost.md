---
__default__: patch
---

Calls to native functions and methods now cost less CPU: a call returns its value without building a result object, and scalar out parameters and enum arguments no longer make extra calls into the native module.
