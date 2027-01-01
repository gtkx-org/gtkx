---
__default__: patch
---

An `AdwNavigationPage` that is no longer rendered leaves the stack of its `AdwNavigationView`. A visible one slides out with its content, also when the app stops rendering it from `onPopped`. The view's `onPopped` and `onReplaced` are not called for changes that GTKX makes.
