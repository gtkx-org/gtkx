---
__default__: patch
---

Pointer helpers of `@gtkx/testing` now act like a real pointer in more places: clicks press the widget GTK picks inside the target, focus text fields and place the cursor, open label links and reach the gestures above a list row, double and triple clicks select a word or a line, buttons cancel the click gestures they claim, and handlers read the held modifiers from `getCurrentEventState()`.
