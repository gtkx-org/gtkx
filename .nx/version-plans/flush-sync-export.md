---
__default__: minor
---

`@gtkx/react` exports `flushSync`, which commits the updates a callback makes before it returns, as React DOM's does. Use it when a later handler in the same main-loop iteration must see an update, such as a `GtkGLArea`'s `onRender` reading the size that `onResize` stored. Node's I/O and timers no longer slow down while GTK keeps idle work ready, and on Bun and Deno the microtasks a callback queues run before the next main-loop iteration, so no keystroke is lost. A pending promise from a GTKX method keeps Node running until it settles, so an entry that awaits GIO work before it mounts no longer exits with code 13 in a production build. A built app that receives `SIGINT`, `SIGTERM` or `SIGHUP` without a listener of its own quits its application first, so effect cleanups run. On Bun, a built app now finds the settings schemas, icons and fonts it bundles.
