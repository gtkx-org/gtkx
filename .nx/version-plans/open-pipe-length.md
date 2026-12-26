---
__default__: patch
---

`GLibUnix.openPipe` now returns both descriptors of the pipe in a project that uses Glitter. It returned only the first.
