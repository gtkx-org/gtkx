---
__default__: patch
---

A `Gst.Query` that a callback or signal handler receives is now borrowed until the handler returns, so pad query functions and `propose-allocation` handlers can answer it; a query kept past its handler now throws.
