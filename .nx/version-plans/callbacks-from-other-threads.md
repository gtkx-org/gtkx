---
__default__: minor
---

A signal handler, callback or virtual function override that a library calls on another thread, such as a GStreamer pad probe, bus sync handler or `appsink` `new-sample` handler, runs on the main thread while the calling thread waits, instead of being skipped. GTKX skips such a call only when the main thread stays inside one native call for about 100 ms, and a skipped pad probe or bus sync handler then passes its buffer or message on instead of dropping it. `t.callback` accepts `fallbackReturn`, the integer a skipped call returns.
