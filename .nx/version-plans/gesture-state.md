---
__default__: patch
---

`userEvent.drag`, `swipe` and `longPress` reject for a touch-only gesture. During a press, a gesture reports it and `reset()` cancels it, and the pressed widget is `:active`. A drag runs a stylus gesture that takes the mouse, and `longPress` presses the widget's center.
