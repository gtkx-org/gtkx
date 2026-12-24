---
__default__: patch
---

An app's `create` hook that replaces a built-in one no longer loses props such as the `file` of a `GtkMediaFile`, and a custom slot takes `false` or an empty array. The errors for unknown props, handlers and elements name the likely prop or the hook to add.
