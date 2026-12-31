---
__default__: patch
---

An `AdwNavigationPage` that is no longer rendered leaves the stack of its `AdwNavigationView`, and slides out with its content if it is visible. The view's `onPopped` and `onReplaced` are not called for changes that GTKX makes.
