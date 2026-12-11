---
__default__: patch
---

Generated fields that hold a pointer, such as `GObject.ParamSpecString.defaultValue`, are now typed as possibly `null`, as they read `null` while the pointer is `NULL`, so TypeScript flags a read without a check.
