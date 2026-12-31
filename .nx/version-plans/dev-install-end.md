---
__default__: patch
---

`gtkx dev` waits for the end of an install before it restarts, so after `gtkx upgrade` it always stops and asks you to start it again. An install that runs while the app loads no longer loads the bindings twice.
