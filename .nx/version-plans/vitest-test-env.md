---
__default__: patch
---

GTKX tests now take GTK and GStreamer variables from Vitest's `test.env`, test files in inline Vitest projects get GTKX's settings, a child process that a test forks runs on the test's display and session bus, and worker threads start faster.
