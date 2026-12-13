---
__default__: patch
---

A struct a call fills, such as the transport `GstRtsp.RTSPTransport.parse` returns, is now released through its library's free function, so the strings and arrays the call stored in it are freed with it instead of leaking.
