---
__default__: patch
---

`GLibUnix.openPipe` now handles both descriptors of the pipe in a project that uses Glitter. It returned only one and wrote past the end of its memory.
