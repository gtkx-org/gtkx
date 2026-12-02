---
__default__: patch
---

`gtkx dev` restarts a worker when a module only the worker imports, such as a file of a linked package, changes between the worker reading it and the dev server starting to watch it. Such an edit used to be lost, and the worker kept running the old code until the next change.
