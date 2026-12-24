---
__default__: patch
---

The `userEvent` reference now says that `type` presses no key for a character, that `hover` can move a pressed pointer, and that `drop` is an in-app drag. When nothing handles its keys, `gtkx_press_keys` names the `v3RealKeyEvents` flag that a terminal needs.
