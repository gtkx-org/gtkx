---
__default__: patch
---

On a registered class that extends a library's `Gio.Initable` or `Gio.AsyncInitable` class, such as `UDisks.Client`, the library's methods and most reads of its properties now throw until `init` or `initAsync` succeeds. Some of them ended the process.
