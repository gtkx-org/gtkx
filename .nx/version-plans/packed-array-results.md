---
__default__: patch
---

String and number arrays of eight or more items that native code returns, such as the lists `GLib.KeyFile` returns, now cross in one buffer, so large ones take about the CPU time they take in GJS instead of several times more.
