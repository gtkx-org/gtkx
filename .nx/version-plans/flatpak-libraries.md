---
__default__: minor
---

`gtkx deploy` now warns when the Flatpak's runtime lacks a shared library that the app's `libraries` or a native addon needs. Codegen finds GIR files where `g-ir-scanner` does, so a source-mode Flatpak can bind a library that its `deploy.flatpak.modules` build.
