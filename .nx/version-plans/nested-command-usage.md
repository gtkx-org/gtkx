---
__default__: patch
---

`--help` now names the whole command, as in `gtkx mcp init`, and states more defaults. `gtkx mcp --cwd ../app init` stops with an error that shows where the options go, and production builds no longer warn about a dropped `Gio.Task` in `copyAsync` and `moveAsync`.
