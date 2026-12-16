---
__default__: patch
---

The runtime's own types now guarantee that a closure compiles a callback signature and that a virtual-function call knows whose vtable it reads, so neither is checked again when it runs.
