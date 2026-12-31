---
__default__: patch
---

Under `gtkx dev --headless`, an app keeps its settings when it relaunches or restarts, until the session stops. There and in tests, every web view of a process now has a size, where all but the first stayed blank.
