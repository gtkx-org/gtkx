---
__default__: patch
---

Pointer handlers under `userEvent`, such as motion handlers under `hover` and drag gestures, now read the modifiers held with `keyboard` from `getCurrentEventState()`, with the pressed button's mask after the press, as with a real pointer.
