---
__default__: patch
---

`waitForElementToBeRemoved` now resolves once a window has closed, once a dialog that opened in a window of its own has closed, and once a `getBy` query in its callback finds nothing.
