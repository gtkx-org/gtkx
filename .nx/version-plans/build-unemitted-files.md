---
__default__: patch
---

`gtkx build` now fails when bundled code loads a file beside its module that the build does not emit, such as a worker pool's script, instead of the built app crashing at run time.
