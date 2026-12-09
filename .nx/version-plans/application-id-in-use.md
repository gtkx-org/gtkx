---
__default__: patch
---

An application element that starts while another application in the same process holds its ID now throws an error with the code `GTKX_APPLICATION_ID_IN_USE` instead of letting GLib print `Failed to register`. Under `gtkx dev`, a Fast Refresh that remounts the application element now restarts the app and names the cause.
