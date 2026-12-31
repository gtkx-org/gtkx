---
__default__: patch
---

`gtkx deploy` now stops before it builds when an AppImage or a Flatpak has no `deploy.categories`, or when a source Flatpak with Glitter sets a `runtimeVersion` that Glitter does not support.
