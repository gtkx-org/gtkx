---
__default__: patch
---

`useSignal` with `isImmediate` now types the handler's parameters as possibly `undefined`, since its first call on connect passes no arguments, so `tsc` catches a handler that would throw while the component mounts.
