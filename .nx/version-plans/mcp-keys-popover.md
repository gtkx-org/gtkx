---
__default__: patch
---

When `gtkx_press_keys` targets a widget that cannot take focus, its result now names the widget the keys actually went to, such as an open popover, instead of the window's focus widget.
