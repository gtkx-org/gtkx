---
__default__: patch
---

`gtkx deploy` now makes an RPM require the shared libraries that native addons and other packaged binaries link, never one that the RPM contains, and an AppImage carries libatomic. Packages require the libraries of a binding store that the app reuses with `codegen: false`, and `--print-manifests` shows the glibc version they need.
