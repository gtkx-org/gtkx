---
__default__: patch
---

The progress and ready handlers of `Gio.File.copyAsync` and `moveAsync` are now typed as `Gio.FileProgressCallback` and `Gio.AsyncReadyCallback`, so TypeScript rejects a handler that expects other arguments.
