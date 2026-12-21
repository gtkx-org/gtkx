---
__default__: patch
---

Pointer arrays that a library hands over with `transfer full`, such as the devices from `GUsb.Context.getDevices`, now keep the reference counts of their elements balanced.
