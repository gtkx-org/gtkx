---
__default__: minor
---

The new `future.v3UseGlitter` flag generates a project's bindings from GTKX's own build of GTK and libadwaita and runs the app on it under `gtkx dev`, `gtkx storybook` and Vitest, after `gtkx build` and in every package from `gtkx deploy`. Without the flag, `gtkx build` warns that GTKX 3 will do so.
