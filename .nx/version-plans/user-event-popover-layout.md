---
__default__: patch
---

`userEvent` waits for a popover that has just opened to be laid out before it acts on a widget inside it. A click, pointer press or other user event sent right after the popover mapped could land at the point (0, 0) of the widget carrying the gesture, because the popover content had no size yet.
