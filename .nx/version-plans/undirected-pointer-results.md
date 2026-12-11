---
__default__: minor
---

Functions and virtual methods that store a result through a pointer GIR leaves without a direction, such as `NM.Setting.getSecretFlags` and `Poppler.dateParse`, are generated again and return the stored value with their other results.
