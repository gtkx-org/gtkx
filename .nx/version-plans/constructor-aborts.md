---
__default__: patch
---

Constructors throw instead of crashing the process when a property their library cannot do without is missing, such as `new Gio.FileIcon()` without `file`, and classes only their library's functions can create, such as `Gio.InetAddress`, refuse `new`.
