---
__default__: minor
---

`GLib.logSetWriterFunc` sets a function that receives every structured log message logged on the main thread, including the criticals GTK logs, so an app can route or filter its logs as in GJS.
