---
__default__: patch
---

The methods that a registered class inherits from a library's `Gio.Initable` or `Gio.AsyncInitable` class, such as `UDisks.Client`, now throw until `init` or `initAsync` succeeds. Some of them ended the process.
