---
__default__: minor
---

Functions that hand a named opaque handle over in full are now generated. A `PolkitAgent.Listener`'s `register` and `registerWithOptions` methods return a `PolkitAgent.RegistrationHandle` that only `PolkitAgent.Listener.unregister` accepts, and `Gst.Clock` gains `newSingleShotId`, `newPeriodicId`, `idRef` and `idUnref`. A function that takes such a handle over accepts only one that a function handed over in full, not one C lent, such as the `id` a `Gst.ClockCallback` receives, and ends it, so passing the same handle again throws instead of reaching freed memory. The new `t.transferredBuffer` descriptor describes such a pointer for `t.bind` and `t.fn`.
