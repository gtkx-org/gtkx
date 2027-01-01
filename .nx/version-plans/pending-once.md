---
__default__: patch
---

A pending `once` now keeps its object alive until it settles or its `signal` aborts, so waiting for a `Gio.FileMonitor` that nothing else references no longer hangs.
