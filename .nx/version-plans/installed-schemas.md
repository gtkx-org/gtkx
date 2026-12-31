---
__default__: minor
---

`gtkx deploy` now installs the app's settings schema in the app's own directory. Stable and beta builds install side by side, an RPM starts from another prefix, and the system's `.gschema.override` files no longer apply. It also warns about `settingsSchemas` that no package provides.
