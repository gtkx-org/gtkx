---
__default__: patch
---

The runtime no longer repeats checks on its own descriptors that its types or code already guarantee, such as a closure's callback signature and the owner of a virtual-function call's vtable.
