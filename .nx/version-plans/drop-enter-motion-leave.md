---
__default__: patch
---

`userEvent.drop` and `userEvent.dragAndDrop` now emit a drop target's `enter` and `motion` before `drop` and its `leave` after it, and a drop happens only when a target's `motion` picks an action, as in a real drag.
