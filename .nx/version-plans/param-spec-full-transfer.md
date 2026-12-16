---
__default__: patch
---

A `GParamSpec` that a function returns with ownership is now sunk only when it is floating, so one that was already sunk is no longer leaked.
