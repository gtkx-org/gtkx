---
__default__: minor
---

The new `future.v3ExactOutputTypes` flag types an output that is `null` after a `false` result as `T | null`, and `GLibUnix.openPipe` returns its descriptors. Without it too, number, boolean and enumeration outputs of calls are no longer typed `| null`.
