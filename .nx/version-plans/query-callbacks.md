---
__default__: patch
---

A `Gst.Query` that a callback, signal handler or pad probe receives, and a mini object lent to a virtual method, are now borrowed until the call returns, so pad query functions, probes and `propose-allocation` handlers can answer queries and elements can write to their buffers. Keep a copy to use one later.
