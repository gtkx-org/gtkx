---
__default__: patch
---

A removed element drops its props, so an object that its own handler, or a function of its layout manager, keeps alive is freed. The `update` of an element behavior that consumed a function runs once more without it, so the behavior can reset it.
