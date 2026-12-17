---
__default__: patch
---

When the application quits, by closing its last window, `application.quit()` or a termination signal, GTKX now unmounts every root, so components above the application element run their effect cleanups before the process exits. Using an object GTKX released during shutdown throws an error that says so.
