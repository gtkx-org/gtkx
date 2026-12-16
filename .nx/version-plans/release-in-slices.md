---
__default__: patch
---

GTKX now releases the native objects of collected wrappers a little at a time across turns of the main loop, so the window keeps drawing while a garbage collection frees many of them.
