---
__default__: patch
---

Key and shortcut handlers that run under `userEvent.keyboard` now read the held modifiers from the controller's `getCurrentEventState()`, as they do with real keys.
