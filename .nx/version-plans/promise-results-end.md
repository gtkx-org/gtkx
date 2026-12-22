---
__default__: patch
---

An asynchronous operation now ends once its promise settles instead of at the next garbage collection, so `Geoclue.Simple` reports every new location.
