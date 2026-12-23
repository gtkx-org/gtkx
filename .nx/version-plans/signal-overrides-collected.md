---
__default__: patch
---

An `on…` method of a registered class, a closure connected to a signal and an emission hook no longer run for an instance whose JavaScript object was garbage-collected, as a virtual function does not.
