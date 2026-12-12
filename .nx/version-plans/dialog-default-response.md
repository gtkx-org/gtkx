---
__default__: patch
---

`AdwAlertDialog` and `AdwMessageDialog` no longer take `null` as a default response, which crashed the process once one was set, and removing `defaultResponse` now keeps the default response instead of crashing.
