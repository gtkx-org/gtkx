---
__default__: patch
---

`AdwWindow`, `AdwApplicationWindow` and their subclasses no longer offer `titlebar` or `child`, which abort the process in libadwaita: passing either now throws, and placement messages no longer suggest them.
