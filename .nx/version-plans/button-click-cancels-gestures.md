---
__default__: patch
---

`userEvent.click` on a button now cancels the click gestures an app added to the button and its ancestors when the button claims the release, as a real click does, instead of releasing them.
