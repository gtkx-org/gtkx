---
__default__: minor
---

When `useToast().show()` finds no `ToastOverlay` mounted under its provider, the toast it returns is never shown and its `onButtonClicked` and `onDismissed` never run, and GTKX now logs a warning in development. The new `future.v3ToastShowErrors` flag makes `show()` throw instead, as it will in GTKX 3.
