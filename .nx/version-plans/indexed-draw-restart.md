---
__default__: patch
---

Indexed draws in `@gtkx/gl` accept any restart index set with `primitiveRestartIndex`. In `PATCHES` draws the restart index counts as a vertex index unless the context reports `PRIMITIVE_RESTART_FOR_PATCHES_SUPPORTED`.
