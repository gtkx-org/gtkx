---
__default__: patch
---

`gtkx deploy` with `deploy.flatpak.shouldInstall` now updates the Flatpak that it installed before, instead of removing it first. An app that calls `relaunch()` after that update no longer fails to start.
