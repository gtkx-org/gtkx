---
__default__: patch
---

`userEvent.click` now presses the widget the pointer lands on inside the one it clicks, as GTK picks it, so a click on a menu button has opened its popover when the click resolves.
