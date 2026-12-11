---
__default__: patch
---

Byte arrays and strings longer than 128 MiB, such as the contents `Gio.File.loadContents` reads from a large file, now come back whole instead of throwing, and a result that cannot be allocated throws an error instead of ending the process.
