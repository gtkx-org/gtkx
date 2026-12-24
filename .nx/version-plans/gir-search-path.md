---
__default__: patch
---

Codegen now finds GIR files where `g-ir-scanner` does: in `GI_GIR_PATH` and in the `gir-1.0` directories of `XDG_DATA_HOME` and `XDG_DATA_DIRS`. A source-mode Flatpak can therefore bind a library that its `deploy.flatpak.modules` build.
