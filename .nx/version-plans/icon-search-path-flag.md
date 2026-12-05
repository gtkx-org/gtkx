---
__default__: minor
---

The new `future.v3IconSearchPath` flag stops a production build from setting `XDG_DATA_DIRS`, as GTKX 3 will: the app then finds its bundled icons and fonts only through the icon search path and the font files the build adds, and `GLib.getSystemDataDirs()` and the processes it starts no longer list the bundle's directory.
