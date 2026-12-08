---
__default__: minor
---

Native calls accept typed arrays and `DataView`s over a `SharedArrayBuffer`. A synchronous call reads and writes the shared memory while it runs, and an asynchronous call copies it first.
