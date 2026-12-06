---
__default__: patch
---

When a second copy of `@gtkx/runtime` loads, for example from the `node_modules` of a linked library checkout, the error now names the version and directory of both copies and says what usually causes it.
