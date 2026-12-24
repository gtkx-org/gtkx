---
__default__: patch
---

The reference now says which closing events a stack screen's `listeners` miss, and that `onStateChange` receives no pages for a tab not opened yet. Save the container ref's `getState()` to restore them.
