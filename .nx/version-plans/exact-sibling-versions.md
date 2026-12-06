---
__default__: patch
---

GTKX packages now require the exact release of each other, in their dependencies and peer dependencies, instead of a `^` range. A project pinned to one release therefore installs that release of every GTKX package, including the ones it does not list. Move all GTKX packages together with `gtkx upgrade`: when only some of them change, npm stops with `ERESOLVE`, pnpm and Yarn warn about unmet peers, and `gtkx dev` names the packages on another version.
