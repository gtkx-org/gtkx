---
__default__: patch
---

`userEvent.paste` now emits `paste-clipboard` as Ctrl+V does, so a widget's paste handlers run and GTK pastes the clipboard, and an image on the clipboard leaves the text unchanged instead of rejecting.
