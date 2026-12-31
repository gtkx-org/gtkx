---
__default__: patch
---

An input method placed in a `GtkEventControllerKey` stays set until the signal handlers that are running have returned. It also stays with a widget that a handler moves to another window.
