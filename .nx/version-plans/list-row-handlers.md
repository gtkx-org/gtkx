---
__default__: patch
---

A `notify` handler that `useSignal` connects to a list row can now change the list, also with `flushSync`. It runs in a microtask after the notification.
