---
__default__: patch
---

On the headless display of tests and `gtkx dev --headless`, windows draw at 60 frames a second, GStreamer's default sinks discard what they receive instead of playing sound or opening a window on the desktop, `swaymsg` reaches the private compositor, variables such as `GSK_RENDERER` set in the shell are kept, and a long `TMPDIR` no longer stops it from starting.
