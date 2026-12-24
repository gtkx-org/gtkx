---
__default__: patch
---

On a slow machine, `userEvent.drop`, `userEvent.dragAndDrop` and the other helpers that move a real pointer no longer reject with "another window covers that point" when the pointer needs several moves to find the widget.
