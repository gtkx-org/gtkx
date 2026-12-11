---
__default__: minor
---

`GstRtp.RTPBuffer.map` and `GstRtp.RTCPBuffer.map` now return the buffer they map, and the RTCP packet functions the packet they fill; each throws on every use once it is unmapped or its mapping failed.
