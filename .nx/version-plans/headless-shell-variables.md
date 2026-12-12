---
__default__: patch
---

`gtkx dev --headless` and `gtkx storybook --headless` now keep a `GSK_RENDERER`, `GSK_DEBUG`, `GDK_DEBUG`, `GDK_DISABLE` or `GTK_DEBUG` set in the shell instead of replacing it with GTKX's value.
