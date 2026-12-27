---
__default__: patch
---

An error in a transition started with `startTransition` from `react` now ends the app like any other uncaught exception. It used to disappear without a message.
