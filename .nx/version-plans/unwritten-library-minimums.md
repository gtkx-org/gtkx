---
__default__: patch
---

`gtkx deploy` now warns when `deploy.minimumLibraryVersions` sets a minimum that the deb or RPM package cannot carry, which is any library other than GTK and libadwaita.
