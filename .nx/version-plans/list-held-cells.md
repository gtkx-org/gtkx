---
__default__: patch
---

List cells now unmount when their row leaves the list for any reason, such as a dropped section, a collapsed tree row or a removal from a model GTKX did not create, instead of when the garbage collector frees a row a test query touched.
