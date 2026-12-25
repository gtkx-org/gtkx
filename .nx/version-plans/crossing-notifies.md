---
__default__: patch
---

`userEvent.hover` and `userEvent.unhover` now notify `contains-pointer` and `is-pointer` on motion controllers, so `onNotifyContainsPointer`, `onNotifyIsPointer` and `useProperty` follow the pointer as they do for a real one.
