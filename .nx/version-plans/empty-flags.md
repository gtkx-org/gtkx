---
__default__: patch
---

Every flags type now accepts `0`, the empty set, including those whose library declares no zero member, so calls such as `builder.createClosure("on_clicked", 0, null)` compile without a cast.
