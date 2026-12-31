---
__default__: patch
---

A script that imports a GTKX package now ends at once on Ctrl+C or `SIGTERM` while it runs synchronous code, and so does a second launch that waits for the running instance. GTKX handles these signals once an application runs, or after `keepAlive(true)` or `onExit()`.
