---
__default__: patch
---

A signal connection holds about a quarter of the JavaScript memory it held, since the connections to one signal share how its handlers are called. Native method calls that pass objects also run fewer instructions.
