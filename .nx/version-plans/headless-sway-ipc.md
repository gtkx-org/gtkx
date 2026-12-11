---
__default__: patch
---

Sway IPC clients such as `swaymsg`, run from tests or `gtkx dev --headless`, now reach the private headless compositor instead of the desktop's, even when the desktop session exports `SWAYSOCK`.
