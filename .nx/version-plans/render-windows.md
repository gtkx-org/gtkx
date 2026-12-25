---
__default__: patch
---

`render` keeps popovers open in a dialog rendered on its own, and waits for an app whose first window suspends on data. Cleanup closes the windows a test leaves open, such as a file chooser, and screenshots draw a popover that has padding of its own where it is on screen.
