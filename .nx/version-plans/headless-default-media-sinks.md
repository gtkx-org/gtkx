---
__default__: patch
---

On the headless display of tests and `gtkx dev --headless`, GStreamer's default audio and video sinks now discard what they receive, so `playbin` and `autovideosink` no longer load GTK 3, hang, play sound or open a window on the desktop.
