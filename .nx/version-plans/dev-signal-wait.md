---
__default__: patch
---

`gtkx dev` now waits for an app that listens for `SIGINT`, `SIGTERM` or `SIGHUP` itself, as the built app does. Press Ctrl+C again to end it at once.
