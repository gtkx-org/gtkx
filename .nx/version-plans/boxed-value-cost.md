---
__default__: patch
---

Records, boxed values and render nodes cost less to create: a record constructor writes its fields in the call that allocates the record, and a wrapper keeps its native handle in a private field.
