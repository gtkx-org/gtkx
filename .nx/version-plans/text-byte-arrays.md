---
__default__: minor
---

A call now accepts a string for a byte array and encodes it as UTF-8, as GJS does, so `terminal.feedChild("ls\n")` works.
