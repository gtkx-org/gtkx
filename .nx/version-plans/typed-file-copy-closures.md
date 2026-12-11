---
__default__: patch
---

A production build that calls `Gio.File.copyAsync` or `moveAsync` no longer warns about a dropped `Gio.Task`: the handlers receive the result as the `Gio.AsyncResult` their type declares.
