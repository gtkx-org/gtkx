---
__default__: patch
---

`playbin` now starts about 5 s sooner on the headless display of tests and `gtkx dev --headless`, because GStreamer no longer tries the `kmssink` video sink there.
