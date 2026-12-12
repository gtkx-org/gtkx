---
__default__: patch
---

`userEvent.keyboard` now gives key controllers the key's keycode in the keyboard layout, and their `getCurrentEvent()` returns the key's `Gdk.KeyEvent` while they handle it, as with real keys.
