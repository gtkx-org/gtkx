---
__default__: patch
---

A widget whose `layoutManager` element is removed gets its own layout manager back and stays laid out. A `GtkPopover` given a `layoutManager`, which GTK does not support, logs a warning in development, and throws under `future.v3ExactPropTypes`.
