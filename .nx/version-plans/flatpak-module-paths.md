---
__default__: minor
---

With `future.v3ProjectModulePaths`, the paths in `deploy.flatpak.modules` start at the project root, and a source Flatpak gets the files beside its manifest. Without the flag, `gtkx deploy` warns about such paths.
