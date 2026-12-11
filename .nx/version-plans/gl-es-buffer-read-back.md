---
__default__: minor
---

`getBufferSubData` from `@gtkx/gl` now reads buffers back on OpenGL ES 3.0 and later contexts, such as a `GtkGLArea`'s default context, by copying a range mapped with `glMapBufferRange`.
