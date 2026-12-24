---
__default__: patch
---

GTKX now frees removed list rows and other released objects while the app keeps updating. `GLib.idleAdd` callbacks also run then, where slow frames used to hold them back until the updates stopped.
