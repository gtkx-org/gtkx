---
__default__: patch
---

The native addon is built against Glitter 50.24, in which a dialog moves between an `AdwWindow` and a `GtkWindow` with its content, keeps a focus widget set in its `closed` handler, and focuses its content the first time it opens in a narrow window, under `v3UseGlitter`.
