---
__default__: patch
---

A package that emits declarations can now re-export `GObject.signalEmit`, which used to fail with TS2883.
