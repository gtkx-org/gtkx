---
__default__: patch
---

Elements of registered application, window and dialog subclasses now run or present as their parent's element does. An app's `create` hook that replaces a built-in one no longer loses props, and the errors for unknown props, handlers and elements name the likely prop or the hook to add.
