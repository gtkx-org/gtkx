---
__default__: patch
---

An application element that starts while another application in the process holds its ID now throws an error with the code `GTKX_APPLICATION_ID_IN_USE`, instead of GLib printing `Failed to register`.
