---
__default__: minor
---

`gtkx build` ships the shared libraries that an addon such as sharp's finds beside itself, and `?worker&url` imports the path of a bundled worker. A component library's build now fails when a module loads a file that the build would leave out.
