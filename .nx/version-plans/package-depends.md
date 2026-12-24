---
__default__: patch
---

`gtkx deploy` now makes an RPM require the shared libraries that native addons and other packaged binaries link, and never one that the RPM contains. The `.deb` warning names those libraries too, but none that GTK's packages bring. Prebuilds for another architecture no longer raise the glibc version that either package requires.
