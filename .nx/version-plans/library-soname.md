---
__default__: patch
---

Generated bindings, and RPMs from `gtkx deploy`, now refer to a library that a GIR names by path, as Astal's do, by its soname, so an app built on one distribution finds it on another or in a Flatpak. `gtkx deploy` warns when a package cannot carry a minimum set in `deploy.minimumLibraryVersions`.
