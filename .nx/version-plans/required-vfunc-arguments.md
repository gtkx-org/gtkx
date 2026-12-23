---
__default__: patch
---

A parent virtual function call given `null` for a required argument, such as `super.vfuncSnapshot(null)`, throws a `TypeError` instead of ending the process.
