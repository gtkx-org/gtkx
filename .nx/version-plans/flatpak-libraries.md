---
__default__: minor
---

`gtkx deploy` now warns when the Flatpak's runtime lacks a shared library that the app's `libraries` or a native addon needs, so that you can build it in `deploy.flatpak.modules`.
