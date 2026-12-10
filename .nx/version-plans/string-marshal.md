---
__default__: patch
---

Passing strings to native functions and reading the strings they return now costs less CPU, a string array crosses as one buffer instead of one array per string, and byte and number arrays a call returns are no longer copied a second time.
