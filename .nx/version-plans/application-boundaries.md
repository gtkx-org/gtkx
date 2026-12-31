---
__default__: patch
---

An application element below a `Suspense` or `Activity` boundary now stays alive while the boundary hides it: content that suspends no longer ends the app, and the app shows again with its state.
