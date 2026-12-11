---
__default__: patch
---

On the headless display of tests and `gtkx dev --headless`, windows now draw at the display's 60 frames a second, so a widget that ticks on every frame no longer starves idle and low-priority GLib callbacks.
